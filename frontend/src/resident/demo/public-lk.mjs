// Демо-эмулятор публичной части API ЛК: то же хранилище кабинета (createDemoStore), только
// операции по токену. Сессии и актора нет: публичное окно ничего не знает о входе сотрудника.
import { createDemoStore } from '../../api/demo.mjs';
import { versionedDemoStorage } from '../../demo/versioned-storage.mjs';
import { createResidentPublicMethods } from '../invitation-methods.mjs';

export function createDemoPublicLk(storage, options = {}) {
  const key = 'smarthome-resident-attempts-v1';
  return createResidentPublicMethods({
    ...createDemoStore(versionedDemoStorage(storage, options.notify)),
    rateStore: {
      get: () => JSON.parse(storage.getItem(key) || 'null'),
      set: (value) => storage.setItem(key, JSON.stringify(value)),
    },
    ...options,
  });
}
