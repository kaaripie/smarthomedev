import type { KeyValueStorage } from '../../types/domain.ts';
// Демо-эмулятор публичной части API ЛК: то же хранилище кабинета (createDemoStore), только
// операции по токену. Сессии и актора нет: публичное окно ничего не знает о входе сотрудника.
import { createDemoStore } from '../../api/demo.ts';
import { versionedDemoStorage } from '../../demo/versioned-storage.ts';
import { createResidentPublicMethods, type RateLimiter } from '../invitation-methods.ts';

export function createDemoPublicLk(
  storage: KeyValueStorage,
  options: { notify?: Parameters<typeof versionedDemoStorage>[1] } & Record<string, unknown> = {},
) {
  const key = 'smarthome-resident-attempts-v1';
  return createResidentPublicMethods({
    ...createDemoStore(versionedDemoStorage(storage, options.notify)),
    rateStore: {
      // Счётчик попыток пишет только set() ниже.
      get: () => JSON.parse(storage.getItem(key) || 'null') as RateLimiter | null,
      set: (value: unknown) => storage.setItem(key, JSON.stringify(value)),
    },
    ...options,
  });
}
