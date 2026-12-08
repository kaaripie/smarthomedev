// Демо-клиент публичной страницы жителя поверх эмулятора API ЛК (api/demo.mjs).
// Из эмулятора берутся ТОЛЬКО публичные операции по токену: роль, актор, сессия
// сотрудника и реестр сюда не передаются и не возвращаются. Все данные — из того же
// демо-состояния ЛК, где менеджер выдаёт и отзывает приглашения.
import { ResidentApiError, projectResidentPage, projectResidentReceipt } from '../contract.mjs';

// Ключ общего демо-состояния ЛК: нужен только чтобы перечитать страницу, когда ЛК
// в другой вкладке что-то изменил (событие storage). Само хранилище здесь не читается.
export const LK_DEMO_STORAGE_KEY = 'smarthome-sdds-registry-v1';

const PUBLIC_OPERATIONS = [
  'getResidentPage',
  'confirmResidentApartment',
  'rejectResidentApartment',
  'getResidentReceipt',
  'loginResidentReceipt',
  'receiveResidentHome',
];

const wait = (ms) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : null);

function supportCode(random) {
  const bytes = new Uint8Array(3);
  random(bytes);
  return `UD-${Array.from(bytes, (v) => v.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
}

function mapError(error) {
  if (error instanceof ResidentApiError) return error;
  if (error?.code === 'RATE_LIMITED') {
    return new ResidentApiError('RATE_LIMITED', 'Слишком много попыток', {
      status: 429,
      retryAfter: error.retryAfter,
    });
  }
  return new ResidentApiError('UNAVAILABLE', 'Сервис навигационной страницы недоступен');
}

export function createResidentDemoClient(
  lk,
  {
    latencyMs = 250,
    actionLatencyMs = 500,
    receiptFailure = () => false,
    random = (bytes) => globalThis.crypto.getRandomValues(bytes),
  } = {},
) {
  const ops = Object.fromEntries(
    PUBLIC_OPERATIONS.map((name) => {
      if (typeof lk?.[name] !== 'function') {
        throw new ResidentApiError('CONFIG', `Эмулятор ЛК не поддерживает ${name}`);
      }
      return [name, lk[name].bind(lk)];
    }),
  );
  async function call(name, token, project, latency = latencyMs) {
    await wait(latency);
    try {
      return project(await ops[name]({ token }));
    } catch (error) {
      throw mapError(error);
    }
  }
  return Object.freeze({
    mode: 'demo',
    storageKey: LK_DEMO_STORAGE_KEY,
    getResidentPage: (token) => call('getResidentPage', token, projectResidentPage),
    async confirmResidentApartment(token) {
      if (receiptFailure()) {
        // Эмуляция отказа платформы УД при выдаче ссылки (NP-35).
        await wait(actionLatencyMs);
        throw new ResidentApiError('RECEIPT_UNAVAILABLE', 'Не удалось получить ссылку', {
          status: 409,
          supportCode: supportCode(random),
        });
      }
      return call('confirmResidentApartment', token, projectResidentPage, actionLatencyMs);
    },
    rejectResidentApartment: (token) =>
      call('rejectResidentApartment', token, projectResidentPage, actionLatencyMs),
    getResidentReceipt: (token) => call('getResidentReceipt', token, projectResidentReceipt),
    loginResidentReceipt: (token) =>
      call('loginResidentReceipt', token, projectResidentReceipt, actionLatencyMs),
    receiveResidentHome: (token) =>
      call('receiveResidentHome', token, projectResidentReceipt, actionLatencyMs),
  });
}
