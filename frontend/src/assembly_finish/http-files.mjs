// HTTP-транспорт файлов упаковки. Бинарь уходит на бекенд ЛК (multipart), в браузере не
// сохраняется; чтение — GET по ссылке, которую сервер выдал и привязал к квартире.
import { assemblyFinishFileRoutes as routes } from './routes.mjs';

const KINDS = ['devices', 'box', 'sealed'];

export function createAssemblyFinishHttpFiles({
  base,
  fetchImpl,
  timeoutMs,
  ensureSession,
  onUnauthorized,
  ApiError,
}) {
  async function call(path, init, read) {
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
        const codes = { 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 413: 'VALIDATION' };
        let error = null;
        try {
          error = (await response.json()).error;
        } catch {
          /* Тело ошибки не JSON. */
        }
        throw Object.assign(
          new ApiError(
            codes[response.status] || (response.status === 422 ? 'VALIDATION' : 'HTTP'),
            typeof error?.message === 'string' && error.message.trim()
              ? error.message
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
    async stagePackingPhoto(input = {}) {
      const { objectId, rowId, expectedRevision, contextToken, kind, code = '', file } = input;
      if (!KINDS.includes(kind) || !(file instanceof Blob))
        throw new ApiError('VALIDATION', 'Некорректная команда');
      const session = await ensureSession();
      const form = new FormData();
      form.set('objectId', objectId);
      form.set('rowId', rowId);
      form.set('expectedRevision', String(expectedRevision));
      form.set('contextToken', contextToken);
      form.set('kind', kind);
      form.set('code', code);
      if (input.takenAt != null) form.set('takenAt', String(input.takenAt));
      form.set('file', file, file.name || 'photo');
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
    async getPackingPhoto({ objectId, rowId, ref, variant = 'thumb' } = {}) {
      await ensureSession();
      const query = new URLSearchParams({ objectId, rowId, ref, variant });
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
