// UC-18 × UC-07/UC-08: сервисная замена прибора в мастере сборки (flowWrongPeripheral /
// flowResetPosition / flowInvalidate эталона v8.12 для serviceWork(a)).
//
// Сервер — serviceAssemblyContext: только по журналу state.services (нет журнала — null),
// поверх activeServiceContext (заявка этой квартиры «Работы начаты», зеркало workCase
// «В работе», назначенный наладчик с грантом объекта, отгружена, не у жителя, started) и:
//  - заявка не связана с работой по изменению (request.workId — контекст UC-12);
//  - нет другой открытой работы (changeWork/rework);
//  - каноническое назначение согласовано: request.worker === row.worker === workCase.workerId
//    (8c96e86: иначе завершение NOT_ASSIGNED_WORKER) — расхождение fail closed.
// Клиент — clientServiceAssemblyContext: только навигация/кнопки по проекции реестра
// serviceContexts {rowId: {active: true}} и зеркалу строки; решение принимает сервер.
// Пауза, pending и операция УД — общие причины сессии (serviceSessionReason, devicePairingReason).
import type { CabinetState, Row } from '../types/domain.ts';
import { activeServiceContext } from '../shipments_service/service-context.ts';
import { objectTechnicians } from './object-technicians.ts';
import { activeChange } from '../template-versions.ts';

export const SERVICE_CONTEXT_TEXT =
  'Работы по изменению и сервису выполняются в отдельном контексте';

const record = (value: unknown): value is Record<string, unknown> =>
  (value && typeof value === 'object' && !Array.isArray(value)) as boolean;
const text = (value: unknown): value is string =>
  typeof value === 'string' && Boolean(value.trim());

function rowAllows(row: Row) {
  return (
    !row.rework && !activeChange(row) && text(row.worker) && row.workCase?.workerId === row.worker
  );
}

export function serviceAssemblyContext(
  state: CabinetState,
  row: Row,
  actorId: string | null | undefined,
) {
  if (!state || !row || !text(actorId) || !Array.isArray(state.services)) return null;
  const context = activeServiceContext(state, row, actorId);
  if (!context) return null;
  const { request } = context;
  // activeServiceContext требует зеркало workCase «В работе»: здесь оно задано.
  const mirror = row.workCase!;
  // Канонический идентификатор и принадлежность: оба serviceId непустые и равны, заявка этой
  // квартиры, зеркало этой строки и объекта (у заявки нет objectId — объект берётся из строки;
  // если поле появится, расхождение fail closed).
  if (!text(request.id) || !text(mirror.serviceId) || mirror.serviceId !== request.id) return null;
  if (request.apt !== row.id || !text(row.obj)) return null;
  if (mirror.rowId !== undefined && mirror.rowId !== row.id) return null;
  if (mirror.obj !== undefined && mirror.obj !== row.obj) return null;
  if (request.objectId !== undefined && request.objectId !== row.obj) return null;
  if (request.obj !== undefined && request.obj !== row.obj) return null;
  if (request.workId || mirror.workId) return null;
  if (request.worker !== row.worker) return null;
  if (!objectTechnicians(state, row.obj).some((person) => person.id === actorId)) return null;
  return rowAllows(row) ? context : null;
}

// Проекция для GET /registry: одна позитивная capability {active:true} только для законной
// рабочей строки (серверный итог того же предиката); для любой иной строки — ничего (ни
// наличия начатой заявки, ни связи, ни id). technician — доверенный грант наладчика объекта
// (как у рабочих команд), а не основная роль навигации: совмещённый РП+наладчик допускается.
export function publicServiceContexts(
  state: CabinetState,
  rows: Row[],
  session: { technician?: boolean; actorId?: string } | null | undefined,
) {
  const result: Record<string, { active: true }> = {};
  if (!session || session.technician !== true || !text(session.actorId)) return result;
  for (const row of rows) {
    if (row.resident || row.worker !== session.actorId || row.workCase?.kind !== 'service')
      continue;
    const live = state.rows.find((item) => item.id === row.id);
    if (live && serviceAssemblyContext(state, live, session.actorId as string)) {
      result[row.id] = { active: true };
    }
  }
  return result;
}

// Клиентская проекция: fail closed по каждому полю, ровно одна запись строки.
export function clientServiceAssemblyContext(
  registry: CabinetState | null | undefined,
  row: Row,
  actorId: string,
) {
  if (!registry || !row || !text(actorId)) return null;
  const item = registry.serviceContexts?.[row.id];
  const mirror = row.workCase;
  if (
    !record(item) ||
    Object.keys(item).length !== 1 ||
    item.active !== true ||
    !record(mirror) ||
    mirror.kind !== 'service' ||
    !text(mirror.serviceId) ||
    mirror.status !== 'В работе' ||
    mirror.workId ||
    (mirror.rowId !== undefined && mirror.rowId !== row.id) ||
    (mirror.obj !== undefined && mirror.obj !== row.obj) ||
    row.worker !== actorId ||
    !row.shipped ||
    row.resident ||
    row.started !== true ||
    !rowAllows(row) ||
    !objectTechnicians(registry, row.obj).some((person) => person.id === actorId)
  ) {
    return null;
  }
  return { client: true };
}
