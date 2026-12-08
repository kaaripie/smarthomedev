import { demoBuild } from '../build-mode.mjs';
import { ResidentApiError } from './contract.mjs';
import { createHttpResidentApi } from './http-resident-api.mjs';

// Клиент публичной страницы жителя. Не использует сессию сотрудника: в HTTP-режиме —
// только публичные операции API ЛК по токену; в демо — публичные операции того же
// эмулятора API ЛК (хранилище api/demo.mjs), в котором менеджер выдаёт и отзывает приглашения.
// Демо-модули загружаются лениво и не попадают в HTTP-сборку.
export const RESIDENT_DEMO_UD_FAILURE_KEY = 'smarthome-resident-demo-ud-failure';

export async function createResidentApi(options = {}) {
  const { mode = 'demo' } = options;
  if (mode === 'http') return createHttpResidentApi(options);
  if (!demoBuild || mode !== 'demo') throw new ResidentApiError('CONFIG', 'Неизвестный режим API');
  const [{ createDemoPublicLk }, { createResidentDemoClient }] = await Promise.all([
    import('./demo/public-lk.mjs'),
    import('./demo/resident-demo-client.mjs'),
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

const OPERATIONS = [
  'getResidentPage',
  'confirmResidentApartment',
  'rejectResidentApartment',
  // Только демо: эмуляция PWA «Салют» по ссылке получения.
  ...(demoBuild ? ['getResidentReceipt', 'loginResidentReceipt', 'receiveResidentHome'] : []),
];

export function createLazyResidentApi(options = {}) {
  let instance;
  const get = () => (instance ||= createResidentApi(options));
  const api = { mode: options.mode ?? 'demo' };
  for (const name of OPERATIONS) {
    api[name] = async (token) => {
      const target = await get();
      if (typeof target[name] !== 'function') {
        throw new ResidentApiError('UNAVAILABLE', 'Операция недоступна');
      }
      return target[name](token);
    };
  }
  api.storageKey = async () => (await get()).storageKey ?? null;
  return Object.freeze(api);
}

const env = import.meta.env || {};
export const residentApi = createLazyResidentApi({
  mode: env.VITE_API_MODE ?? 'demo',
  baseUrl: env.VITE_API_BASE_URL ?? '/api/cabinet/v1',
});
