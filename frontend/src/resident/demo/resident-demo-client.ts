// Демо-клиент публичной страницы жителя поверх эмулятора API ЛК (api/demo.ts).
// Из эмулятора берутся ТОЛЬКО публичные операции по токену: роль, актор, сессия
// сотрудника и реестр сюда не передаются и не возвращаются. Все данные — из того же
// демо-состояния ЛК, где менеджер выдаёт и отзывает приглашения.
import { ResidentApiError, projectResidentPage, projectResidentReceipt } from '../contract.ts';

/** Публичная операция эмулятора ЛК по токену (createResidentPublicMethods). */
type PublicOperation = (body: { token: string }) => Promise<unknown>;
/** Параметры демо-клиента: задержки и эмуляция отказа платформы (NP-35). */
export interface ResidentDemoOptions {
  latencyMs?: number;
  actionLatencyMs?: number;
  receiptFailure?: () => boolean;
  random?: (bytes: Uint8Array<ArrayBuffer>) => unknown;
}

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

const wait = (ms: number) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : null);

function supportCode(random: NonNullable<ResidentDemoOptions['random']>) {
  const bytes = new Uint8Array(3);
  random(bytes);
  return `UD-${Array.from(bytes, (v) => v.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
}

function mapError(error: unknown) {
  if (error instanceof ResidentApiError) return error;
  const failure = error as { code?: string; retryAfter?: number | null } | null;
  if (failure?.code === 'RATE_LIMITED') {
    return new ResidentApiError('RATE_LIMITED', 'Слишком много попыток', {
      status: 429,
      retryAfter: failure.retryAfter,
    });
  }
  return new ResidentApiError('UNAVAILABLE', 'Сервис навигационной страницы недоступен');
}

export function createResidentDemoClient(
  lk: object | null | undefined,
  {
    latencyMs = 250,
    actionLatencyMs = 500,
    receiptFailure = () => false,
    random = (bytes: Uint8Array<ArrayBuffer>) => globalThis.crypto.getRandomValues(bytes),
  }: ResidentDemoOptions = {},
) {
  const methods = lk as Record<string, PublicOperation> | null | undefined;
  const ops = Object.fromEntries(
    PUBLIC_OPERATIONS.map((name) => {
      if (typeof methods?.[name] !== 'function') {
        throw new ResidentApiError('CONFIG', `Эмулятор ЛК не поддерживает ${name}`);
      }
      return [name, methods[name].bind(lk)];
    }),
  );
  async function call<T>(
    name: string,
    token: string,
    project: (body: unknown) => T,
    latency = latencyMs,
  ) {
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
    getResidentPage: (token: string) => call('getResidentPage', token, projectResidentPage),
    async confirmResidentApartment(token: string) {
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
    rejectResidentApartment: (token: string) =>
      call('rejectResidentApartment', token, projectResidentPage, actionLatencyMs),
    getResidentReceipt: (token: string) =>
      call('getResidentReceipt', token, projectResidentReceipt),
    loginResidentReceipt: (token: string) =>
      call('loginResidentReceipt', token, projectResidentReceipt, actionLatencyMs),
    receiveResidentHome: (token: string) =>
      call('receiveResidentHome', token, projectResidentReceipt, actionLatencyMs),
  });
}
