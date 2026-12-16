// Синтетическая история сервисных заявок для НОВОГО демо (initialRegistryState / сброс).
// Сохранённые ранее рабочие области не дополняются: флаг row.service без записи заявки
// остаётся «наследием» (fail closed, без выдуманных автора/решения/исполнителя).
// Структура – seedServiceRequestDemo прототипа v8.12 на квартирах и людях эмулятора R4.
import type { CabinetState, ServiceRequest } from '../types/domain.ts';
import { isOpenServiceRequest, serviceStatuses, syncServiceMirror } from './service-rules.ts';

const request = (
  id: string,
  apt: string,
  fields: Partial<ServiceRequest> & { status: string },
): ServiceRequest => ({ id, kind: 'request', apt, managed: false, ...fields });
// Р-131: заявок нет – только завершённый (SRV-101) и начатый (SRV-103) сервис, оба начаты
// интегратором «Вернуть в работу» отгруженного комплекта.
export function demoServiceRequests() {
  return [
    request('SRV-101', 'a6', {
      status: serviceStatuses.done,
      origin: 'Интегратор',
      by: 'rp',
      byName: 'РП Демо',
      at: '2026-11-19T06:30:00.000Z',
      problem: 'Перенастроить сценарий «Ухожу» после замены датчика двери.',
      stage: 'tests',
      worker: 'w2',
      initialWorker: 'w2',
      startedAt: '2026-11-19T06:30:00.000Z',
      startedBy: 'rp',
      completion: 'Сценарий перенастроен, связанные проверки пройдены повторно.',
      completedAt: '2026-11-19T10:10:00.000Z',
      completedBy: 'w2',
    }),
    request('SRV-103', 'a9', {
      status: serviceStatuses.started,
      origin: 'Интегратор',
      by: 'rp',
      byName: 'РП Демо',
      at: '2026-11-26T07:40:00.000Z',
      problem: 'Не срабатывает датчик протечки в ванной.',
      stage: 'devices',
      worker: 'w1',
      initialWorker: 'w1',
      startedAt: '2026-11-26T07:40:00.000Z',
      startedBy: 'rp',
    }),
  ];
}

// Применяется только к свежему состоянию эмулятора.
export function seedDemoServices(state: CabinetState) {
  state.services = demoServiceRequests();
  state.serviceSequence = 103;
  for (const row of state.rows) syncServiceMirror(state, row.id);
  return state;
}

const text = (value: unknown): value is string =>
  typeof value === 'string' && Boolean(value.trim());

const LEGACY_REQUESTS = ['На подтверждении', 'Подтверждена', 'Отклонена', 'Отозвана', 'Отозвано'];

/**
 * Р-131: старые сохранения. Заявки «На подтверждении» и «Подтверждена» (К10/К11) – не начатый
 * сервис: комплект остаётся К9. Отклонённые и отозванные – не итог «Работ». Такие записи
 * удаляются; начатый и завершённый сервис сохраняются, «Место» и «Вид работ» отбрасываются.
 */
export function legacyServiceState(state: CabinetState) {
  if (!Array.isArray(state?.services)) return state;
  const dropped = new Set<string>();
  state.services = state.services.filter((item) => {
    if (!LEGACY_REQUESTS.includes(item?.status)) return true;
    dropped.add(item.apt);
    return false;
  });
  for (const item of state.services) {
    if (!item || typeof item !== 'object') continue;
    for (const key of ['place', 'workTypes', 'decision', 'withdrawnAt', 'revokeComment'])
      delete (item as Record<string, unknown>)[key];
  }
  for (const id of dropped) {
    const row = state.rows?.find((item) => item?.id === id);
    if (!row || state.services.some((item) => item.apt === id && isOpenServiceRequest(item)))
      continue;
    if (row.workCase?.kind === 'service') delete row.workCase;
    delete row.service;
  }
  return state;
}

// Схема state.services для migrateRegistryState: при нарушении – повреждённые демоданные.
export function checkServiceState(state: CabinetState) {
  if (state.services === undefined) return true;
  if (!Array.isArray(state.services)) return false;
  const statuses = new Set(Object.values(serviceStatuses));
  const ids = new Set();
  const open = new Set();
  for (const item of state.services) {
    if (
      !item ||
      typeof item !== 'object' ||
      !text(item.id) ||
      ids.has(item.id) ||
      item.kind !== 'request' ||
      !statuses.has(item.status) ||
      !state.rows.some((row) => row.id === item.apt)
    ) {
      return false;
    }
    ids.add(item.id);
    if (isOpenServiceRequest(item)) {
      if (open.has(item.apt)) return false;
      open.add(item.apt);
    }
  }
  return state.serviceSequence === undefined || Number.isSafeInteger(state.serviceSequence);
}
