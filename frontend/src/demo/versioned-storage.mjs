import { freshCabinetState } from './initial-state.mjs';
import { demoSeedVersion } from './seed-version.mjs';
import {
  kitStatuses,
  statusAfterCommand,
  storeKitState,
  validKitWorker,
} from '../api/kit-lifecycle.mjs';
import { publishNotice } from '../notice-channel.mjs';

const key = 'smarthome-sdds-registry-v1';
function needsReset(raw) {
  let state;
  try {
    state = JSON.parse(raw);
  } catch {
    return false;
  }
  // Неизвестный формат или ошибка предметной области сами по себе не разрешают перезапись.
  if (![1, 2, 3].includes(state?.schema) || !Array.isArray(state.rows)) return false;
  if (!Number.isSafeInteger(state.demoSeedVersion) || state.demoSeedVersion < demoSeedVersion)
    return true;
  return state.rows.some((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
    if (
      (state.schema === 3 || Object.hasOwn(row, 'kitStatus')) &&
      !Object.hasOwn(kitStatuses, row.kitStatus)
    )
      return true;
    const status =
      state.schema === 3
        ? row.kitStatus
        : statusAfterCommand(row, Array.isArray(state.services) ? state.services : []);
    return !validKitWorker(row, status);
  });
}
export function versionedDemoStorage(storage, notify = publishNotice) {
  let validRaw;
  return {
    getItem(name) {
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
    setItem(name, value) {
      storage.setItem(name, value);
      if (name === key) validRaw = value;
    },
    removeItem(name) {
      storage.removeItem(name);
      if (name === key) validRaw = undefined;
    },
  };
}
