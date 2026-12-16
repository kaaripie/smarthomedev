// Связанная с работой по обновлению шаблона запись сервиса (решение «Обновить» внутри
// начатого сервиса, как у начатой сборки – Р-123, Р-131). Чистые функции над черновиком
// состояния внутри команды вызывающего модуля (scenarios/version-decisions): сами не сохраняют
// и не увеличивают revision. Единственный источник статуса сервиса – запись в state.services;
// row.workCase.status – только зеркало для отображения.
import type { CabinetState, ServiceRequest } from '../types/domain.ts';
import { serviceStatuses, syncServiceMirror } from './service-rules.ts';

export const linkedServiceTexts = Object.freeze({
  notApproved: 'Сервис не в работе: начать работу по обновлению нельзя',
});

export class LinkedServiceError extends Error {
  code: string;
  reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.code = 'CONFLICT';
    this.reason = reason;
  }
}

function residentGuard(state: CabinetState, workId: string) {
  const request = (state.services || []).find((item) => item.workId === workId);
  const row = request && state.rows.find((item) => item.id === request.apt);
  if (row?.resident) throw new LinkedServiceError('RESIDENT_ACCEPTED', 'Проект принят жителем');
}

export const linkedServiceFor = (state: CabinetState, workId: string) =>
  (state.services || []).find((item) => item.workId === workId) || null;

// Можно ли начать работу по обновлению отгруженного комплекта.
export function linkedServiceStartBlocker(state: CabinetState, workId: string) {
  const request = linkedServiceFor(state, workId);
  if (!request) return null; // работа не требует сервиса (комплект не отгружен)
  return request.status === serviceStatuses.started
    ? null
    : { reason: 'SERVICE_NOT_APPROVED', message: linkedServiceTexts.notApproved };
}

// Зеркало статуса заявки в row.workCase и флаг row.service – общая функция правил.
export const mirrorLinkedService = (state: CabinetState, request: Pick<ServiceRequest, 'apt'>) =>
  syncServiceMirror(state, request.apt);

// startChangeWork внутри начатого сервиса (Р-131: сервис сразу «Работы начаты»).
export function startLinkedService(
  state: CabinetState,
  { workId, actorId, at }: { workId: string; actorId: string; at: string },
) {
  residentGuard(state, workId);
  const blocker = linkedServiceStartBlocker(state, workId);
  if (blocker) throw new LinkedServiceError(blocker.reason, blocker.message);
  const request = linkedServiceFor(state, workId);
  if (!request || request.status === serviceStatuses.started) return request;
  request.status = serviceStatuses.started;
  request.startedAt = at;
  request.startedBy = actorId;
  request.worker = actorId;
  mirrorLinkedService(state, request);
  return request;
}
