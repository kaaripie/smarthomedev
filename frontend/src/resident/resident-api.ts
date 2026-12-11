import { demoBuild } from '../build-mode.ts';
import { ResidentApiError } from './contract.ts';
import { createHttpResidentApi } from './http-resident-api.ts';
import type { HttpResidentOptions } from './http-resident-api.ts';
import type { ResidentDemoOptions } from './demo/resident-demo-client.ts';
// Публичный модуль не импортирует типы кабинета (invitation.test: изоляция) — хранилище
// описано структурно, как KeyValueStorage в types/domain.ts.
type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Параметры клиента страницы жителя: режим, адрес API, подмены демо для тестов. */
export interface ResidentApiOptions
  extends HttpResidentOptions,
    Omit<ResidentDemoOptions, 'random'> {
  mode?: string;
  storage?: KeyValueStorage;
  createLk?: (storage: KeyValueStorage) => object;
}
/** Операция страницы по токену; ответ — после белого списка contract.ts. */
type TokenOperation = (token: string) => Promise<unknown>;

// Клиент публичной страницы жителя. Не использует сессию сотрудника: в HTTP-режиме —
// только публичные операции API ЛК по токену; в демо — публичные операции того же
// эмулятора API ЛК (хранилище api/demo.ts), в котором менеджер выдаёт и отзывает приглашения.
// Демо-модули загружаются лениво и не попадают в HTTP-сборку.
export const RESIDENT_DEMO_UD_FAILURE_KEY = 'smarthome-resident-demo-ud-failure';

export async function createResidentApi(options: ResidentApiOptions = {}) {
  const { mode = 'demo' } = options;
  if (mode === 'http') return createHttpResidentApi(options);
  if (!demoBuild || mode !== 'demo') throw new ResidentApiError('CONFIG', 'Неизвестный режим API');
  const [{ createDemoPublicLk }, { createResidentDemoClient }] = await Promise.all([
    import('./demo/public-lk.ts'),
    import('./demo/resident-demo-client.ts'),
  ]);
  const storage = options.storage ?? globalThis.localStorage;
  const lk = (options.createLk ?? createDemoPublicLk)(storage);
  return createResidentDemoClient(lk, {
    latencyMs: options.latencyMs ?? 250,
    actionLatencyMs: options.actionLatencyMs ?? 500,
    receiptFailure:
      options.receiptFailure ??
      (() => {
        try {
          return globalThis.sessionStorage?.getItem(RESIDENT_DEMO_UD_FAILURE_KEY) === '1';
        } catch {
          return false;
        }
      }),
  });
}

const OPERATIONS: string[] = [
  'getResidentPage',
  'confirmResidentApartment',
  'rejectResidentApartment',
  // Только демо: эмуляция PWA «Салют» по ссылке получения.
  ...(demoBuild ? ['getResidentReceipt', 'loginResidentReceipt', 'receiveResidentHome'] : []),
];

export function createLazyResidentApi(options: ResidentApiOptions = {}) {
  let instance: ReturnType<typeof createResidentApi> | undefined;
  const get = () => (instance ||= createResidentApi(options));
  // Операции добавляются по списку OPERATIONS (демо-операции — только в demo-сборке).
  const api: Record<string, unknown> & { mode: string } = { mode: options.mode ?? 'demo' };
  for (const name of OPERATIONS) {
    api[name] = async (token: string) => {
      const target = (await get()) as unknown as Record<string, TokenOperation | undefined>;
      const operation = target[name];
      if (typeof operation !== 'function') {
        throw new ResidentApiError('UNAVAILABLE', 'Операция недоступна');
      }
      return operation.call(target, token);
    };
  }
  api.storageKey = async () => ((await get()) as { storageKey?: string }).storageKey ?? null;
  return Object.freeze(api);
}

const env: Partial<ImportMetaEnv> = import.meta.env || {};
export const residentApi = createLazyResidentApi({
  mode: env.VITE_API_MODE ?? 'demo',
  baseUrl: env.VITE_API_BASE_URL ?? '/api/cabinet/v1',
});
