import { ResidentApiError, projectResidentPage, retryAfterSeconds } from './contract.ts';
import { isNavigationToken } from './route.ts';
import type { ResidentPageView } from './contract.ts';

// Публичные операции API ЛК страницы жителя: чтение состояния, «Да, это моя квартира»
// (выдать ссылку получения) и «Да, отозвать приглашение» (не моя квартира).
// Токен передаётся в теле POST, а не в пути: так он не попадает в журналы доступа,
// кеши и заголовок Referer. Запрос идёт без cookie сотрудника (credentials: 'omit').
export const RESIDENT_PAGE_PATH = '/public/resident/navigation';
export const RESIDENT_CONFIRM_PATH = '/public/resident/navigation/confirm';
export const RESIDENT_REJECT_PATH = '/public/resident/navigation/reject';

function apiBase(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ResidentApiError('CONFIG', 'Не задан адрес API кабинета');
  }
  const relative = value.startsWith('/') && !value.startsWith('//');
  let parsed;
  try {
    parsed = new URL(value, 'http://localhost');
  } catch {
    throw new ResidentApiError('CONFIG', 'Некорректный адрес API кабинета');
  }
  if (
    (!relative && !/^https?:\/\//.test(value)) ||
    value.includes('\\') ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new ResidentApiError('CONFIG', 'Используйте HTTP(S) URL или путь без query и секретов');
  }
  return value.replace(/\/+$/, '');
}

const unavailable = (status = 0) =>
  new ResidentApiError('UNAVAILABLE', 'Сервис навигационной страницы недоступен', { status });

/** Параметры HTTP-клиента страницы жителя (fetchImpl/таймауты — для тестов). */
export interface HttpResidentOptions {
  baseUrl?: unknown;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  actionTimeoutMs?: number;
}

export function createHttpResidentApi({
  baseUrl = '/api/cabinet/v1',
  fetchImpl = globalThis.fetch,
  timeoutMs = 10000,
  actionTimeoutMs = 15000,
}: HttpResidentOptions = {}) {
  const base = apiBase(baseUrl);
  if (
    typeof fetchImpl !== 'function' ||
    ![timeoutMs, actionTimeoutMs].every((ms) => Number.isFinite(ms) && ms > 0)
  ) {
    throw new ResidentApiError('CONFIG', 'Некорректная конфигурация HTTP-клиента');
  }

  async function post(path: string, token: string, limitMs = timeoutMs): Promise<ResidentPageView> {
    // Недопустимый токен не отправляется на сервер: результат неотличим от неизвестного.
    if (!isNavigationToken(token)) return { state: 'NP-01' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limitMs);
    let response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
        signal: controller.signal,
      });
    } catch {
      throw unavailable();
    } finally {
      clearTimeout(timer);
    }
    if (response.status === 429) {
      let details = null;
      try {
        details = (await response.json())?.error?.details;
      } catch {
        details = null;
      }
      const header = response.headers?.get?.('Retry-After');
      throw new ResidentApiError('RATE_LIMITED', 'Слишком много попыток', {
        status: 429,
        retryAfter: retryAfterSeconds(details?.retryAfter ?? header),
      });
    }
    if (response.status === 404) return { state: 'NP-01' };
    if (response.status === 409) {
      // Платформа УД не выдала ссылку получения (NP-35): только безопасный код поддержки.
      let error = null;
      try {
        error = (await response.json())?.error;
      } catch {
        error = null;
      }
      if (error?.code === 'RECEIPT_UNAVAILABLE') {
        throw new ResidentApiError('RECEIPT_UNAVAILABLE', 'Не удалось получить ссылку', {
          status: 409,
          supportCode: error.details?.supportCode,
        });
      }
      throw unavailable(409);
    }
    if (!response.ok) throw unavailable(response.status);
    let body;
    try {
      body = await response.json();
    } catch {
      throw unavailable(response.status);
    }
    try {
      return projectResidentPage(body);
    } catch {
      throw unavailable(response.status);
    }
  }

  return Object.freeze({
    mode: 'http',
    getResidentPage: (token: string) => post(RESIDENT_PAGE_PATH, token),
    confirmResidentApartment: (token: string) =>
      post(RESIDENT_CONFIRM_PATH, token, actionTimeoutMs),
    rejectResidentApartment: (token: string) => post(RESIDENT_REJECT_PATH, token, actionTimeoutMs),
  });
}
