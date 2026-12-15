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
const decision = (result: string, by: string, byName: string, at: string, comment: string) => ({
  result,
  by,
  byName,
  at,
  comment,
});

export function demoServiceRequests() {
  return [
    request('SRV-101', 'a6', {
      status: serviceStatuses.done,
      origin: 'Интегратор',
      by: 'rp',
      byName: 'РП Демо',
      at: '2026-11-18T07:20:00.000Z',
      problem: 'Перенастроить сценарий «Ухожу» после замены датчика двери.',
      place: 'Стенд',
      worker: 'w2',
      decision: decision(
        serviceStatuses.approved,
        'dev',
        'Застройщик Демо',
        '2026-11-18T09:05:00.000Z',
        'Подтверждаем, комплект доступен на стенде.',
      ),
      startedAt: '2026-11-19T06:30:00.000Z',
      startedBy: 'w2',
      completion: 'Сценарий перенастроен, связанные проверки пройдены повторно.',
      completedAt: '2026-11-19T10:10:00.000Z',
      completedBy: 'w2',
    }),
    request('SRV-102', 'a9', {
      status: serviceStatuses.rejected,
      origin: 'Застройщик',
      by: 'dev',
      byName: 'Застройщик Демо',
      at: '2026-11-24T06:45:00.000Z',
      problem: 'Перенести колонку на кухне ближе к окну: житель просит другое место.',
      place: 'Квартира',
      worker: null,
      decision: decision(
        serviceStatuses.rejected,
        'rp',
        'РП Демо',
        '2026-11-24T09:00:00.000Z',
        'Место колонки выбирает житель, к составу комплекта это не относится.',
      ),
    }),
    request('SRV-103', 'a9', {
      status: serviceStatuses.approved,
      origin: 'Застройщик',
      by: 'dev',
      byName: 'Застройщик Демо',
      at: '2026-11-25T08:10:00.000Z',
      problem: 'Не срабатывает датчик протечки в ванной.',
      place: 'Квартира',
      worker: 'w1',
      decision: decision(
        serviceStatuses.approved,
        'rp',
        'РП Демо',
        '2026-11-25T11:30:00.000Z',
        'Подтверждаем, наладчик согласует визит.',
      ),
    }),
    request('SRV-104', 'a12', {
      status: serviceStatuses.approved,
      origin: 'Застройщик',
      by: 'dev',
      byName: 'Застройщик Демо',
      at: '2026-12-08T07:15:00.000Z',
      problem: 'Свет в прихожей включается от выключателя S1 с задержкой 3–4 секунды.',
      place: 'Квартира',
      worker: 'w2',
      decision: decision(
        serviceStatuses.approved,
        'rp',
        'РП Демо',
        '2026-12-08T10:20:00.000Z',
        'Подтверждаем, наладчик проверит выключатель и сценарий освещения на объекте.',
      ),
    }),
  ];
}

// Применяется только к свежему состоянию эмулятора.
export function seedDemoServices(state: CabinetState) {
  state.services = demoServiceRequests();
  state.serviceSequence = 104;
  for (const row of state.rows) syncServiceMirror(state, row.id);
  return state;
}

const text = (value: unknown): value is string =>
  typeof value === 'string' && Boolean(value.trim());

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
