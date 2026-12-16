import type { KeyValueStorage, Row, ServiceRequest } from '../types/domain.ts';
import { freshCabinetState } from './initial-state.ts';
import { demoSeedVersion } from './seed-version.ts';
import {
  kitStatuses,
  legacyKitRow,
  statusAfterCommand,
  storeKitState,
  validKitWorker,
} from '../api/kit-lifecycle.ts';
import { publishNotice } from '../notice-channel.ts';

const key = 'smarthome-sdds-registry-v1';
/** Сохранённое состояние до проверки: поля читаются с проверкой формы. */
type StoredState = {
  schema?: unknown;
  rows?: unknown;
  demoSeedVersion?: unknown;
  services?: unknown;
} | null;

function needsReset(raw: string) {
  let state: StoredState;
  try {
    state = JSON.parse(raw);
  } catch {
    return false;
  }
  // Неизвестный формат или ошибка предметной области сами по себе не разрешают перезапись.
  if (!state || ![1, 2, 3].includes(state.schema as number) || !Array.isArray(state.rows))
    return false;
  if (
    !Number.isSafeInteger(state.demoSeedVersion) ||
    (state.demoSeedVersion as number) < demoSeedVersion
  )
    return true;
  const schema = state.schema;
  const services = (Array.isArray(state.services) ? state.services : []) as ServiceRequest[];
  return (state.rows as Row[]).some((stored) => {
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return false;
    // Р-129/Р-130: K4d – обычная пауза K4, доработка – К3 на «Упаковке»; сброса демо нет.
    const row = legacyKitRow(stored);
    if (
      (schema === 3 || Object.hasOwn(row, 'kitStatus')) &&
      !Object.hasOwn(kitStatuses, row.kitStatus as string)
    )
      return true;
    const status = schema === 3 ? (row.kitStatus as string) : statusAfterCommand(row, services);
    return !validKitWorker(row, status);
  });
}
export function versionedDemoStorage(storage: KeyValueStorage, notify = publishNotice) {
  let validRaw: string | null | undefined;
  return {
    getItem(name: string) {
      const raw = storage.getItem(name);
      if (name !== key || raw === null || raw === validRaw) return raw;
      if (needsReset(raw)) {
        // Ошибки самого хранилища не маскируем под успешное восстановление.
        storeKitState(storage, key, freshCabinetState(), { replace: true });
        validRaw = storage.getItem(key);
        notify('Демоданные устарели и сброшены', { view: 'negative' });
      } else validRaw = raw;
      return validRaw;
    },
    setItem(name: string, value: string) {
      storage.setItem(name, value);
      if (name === key) validRaw = value;
    },
    removeItem(name: string) {
      storage.removeItem(name);
      if (name === key) validRaw = undefined;
    },
  };
}
