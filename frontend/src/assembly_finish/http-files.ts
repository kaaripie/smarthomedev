// HTTP-транспорт файлов упаковки. Бинарь уходит на бекенд ЛК (multipart), в браузере не
// сохраняется; чтение — GET по ссылке, которую сервер выдал и привязал к квартире.
import { assemblyFinishFileRoutes as routes } from './routes.ts';

const KINDS = ['devices', 'box', 'sealed'];

/** Класс ошибки HTTP-клиента (ApplicationApiError). */
type HttpApiErrorClass = new (
  code: string,
  message: string,
  options?: { status?: number },
) => Error & { code: string };

export interface AssemblyFinishHttpFilesDeps {
  base: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  ensureSession: () => Promise<{ csrfToken: string }>;
  onUnauthorized: () => void;
  ApiError: HttpApiErrorClass;
}

/** Тело POST /uploads/packing-photo (multipart). */
export interface StagePackingPhotoInput {
  objectId?: string;
  rowId?: string;
  expectedRevision?: number;
  contextToken?: string;
  kind?: string;
  code?: string;
  file?: unknown;
  takenAt?: unknown;
  thumb?: unknown;
}

/** Запрос GET /files/packing-photo. */
export interface PackingPhotoQuery {
  objectId?: string;
  rowId?: string;
  ref?: string;
  variant?: string;
}

export function createAssemblyFinishHttpFiles({
  base,
  fetchImpl,
  timeoutMs,
  ensureSession,
  onUnauthorized,
  ApiError,
}: AssemblyFinishHttpFilesDeps) {
  async function call<T>(
    path: string,
    init: RequestInit,
    read: (response: Response) => Promise<T>,
  ) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(base + path, {
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
        ...init,
      });
      if (response.status === 401) {
        onUnauthorized();
        throw new ApiError('AUTH_REQUIRED', 'Требуется вход в систему', { status: 401 });
      }
      if (!response.ok) {
        const codes: Record<number, string> = {
          403: 'FORBIDDEN',
          404: 'NOT_FOUND',
          409: 'CONFLICT',
          413: 'VALIDATION',
        };
        let error: { message?: unknown; reason?: unknown; details?: unknown } | null = null;
        try {
          error = (await response.json()).error;
        } catch {
          /* Тело ошибки не JSON. */
        }
        throw Object.assign(
          new ApiError(
            codes[response.status] || (response.status === 422 ? 'VALIDATION' : 'HTTP'),
            typeof error?.message === 'string' && error.message.trim()
              ? (error.message as string)
              : 'Ошибка API кабинета: ' + response.status,
            { status: response.status },
          ),
          { reason: error?.reason, details: error?.details },
        );
      }
      return await read(response);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError('NETWORK', 'Не удалось передать фото: API кабинета недоступен');
    } finally {
      clearTimeout(timer);
    }
  }
  const contract = () => new ApiError('CONTRACT', 'Некорректный ответ API кабинета');
  return {
    async stagePackingPhoto(input: StagePackingPhotoInput = {}) {
      const { objectId, rowId, expectedRevision, contextToken, kind, code = '', file } = input;
      if (!KINDS.includes(kind as string) || !(file instanceof Blob))
        throw new ApiError('VALIDATION', 'Некорректная команда');
      const session = await ensureSession();
      const form = new FormData();
      form.set('objectId', objectId as string);
      form.set('rowId', rowId as string);
      form.set('expectedRevision', String(expectedRevision));
      form.set('contextToken', contextToken as string);
      form.set('kind', kind as string);
      form.set('code', code);
      if (input.takenAt != null) form.set('takenAt', String(input.takenAt));
      form.set('file', file, (file as Blob & { name?: string }).name || 'photo');
      if (input.thumb instanceof Blob) form.set('thumb', input.thumb, 'thumb.jpg');
      return call(
        routes.stagePackingPhoto,
        {
          method: 'POST',
          headers: { Accept: 'application/json', 'X-CSRF-Token': session.csrfToken },
          body: form,
        },
        async (response) => {
          const body = await response.json().catch(() => null);
          if (typeof body?.uploadId !== 'string' || !body.uploadId) throw contract();
          return body;
        },
      );
    },
    async getPackingPhoto({ objectId, rowId, ref, variant = 'thumb' }: PackingPhotoQuery = {}) {
      await ensureSession();
      // Как и в исходном коде: отсутствующее поле уходит строкой 'undefined' (сервер отклонит).
      const query = new URLSearchParams({ objectId, rowId, ref, variant } as Record<
        string,
        string
      >);
      return call(
        routes.getPackingPhoto + '?' + query,
        { method: 'GET', headers: { Accept: 'image/*' } },
        async (response) => {
          const blob = await response.blob();
          if (!/^image\//.test(blob.type)) throw contract();
          return blob;
        },
      );
    },
  };
}
