// Демо-эмулятор публичной части API ЛК: то же хранилище кабинета (createDemoStore), только
// операции по токену. Сессии и актора нет: публичное окно ничего не знает о входе сотрудника.
import { createDemoStore } from '../../api/demo.mjs';
import { createResidentPublicMethods } from '../invitation-methods.mjs';

export function createDemoPublicLk(storage, options = {}) {
  return createResidentPublicMethods({ ...createDemoStore(storage), ...options });
}
