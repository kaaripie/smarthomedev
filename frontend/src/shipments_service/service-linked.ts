// Связанная с работой по обновлению шаблона сервисная заявка (эталон v8.12: commitChange,
// startChangeWork; отзыв и автозавершение удалены вместе с разукомплектованием). Чистые функции над черновиком
// состояния внутри команды вызывающего модуля (scenarios/version-decisions): сами не сохраняют
// и не увеличивают revision. Единственный источник статуса сервиса – запись в state.services;
// row.workCase.status – только зеркало для отображения.
import type { CabinetState, ServiceRequest } from '../types/domain.ts';
import { serviceOpenFor, serviceStatuses, syncServiceMirror } from './service-rules.ts';

export const linkedServiceTexts = Object.freeze({
  notApproved: 'Сервис ещё не подтверждён второй стороной: начать работу нельзя',
  notApprovedTitle: 'Сначала сервис должна подтвердить вторая сторона',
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
  return [serviceStatuses.approved, serviceStatuses.started].includes(request.status)
    ? null
    : { reason: 'SERVICE_NOT_APPROVED', message: linkedServiceTexts.notApproved };
}

// Зеркало статуса заявки в row.workCase и флаг row.service – общая функция правил.
export const mirrorLinkedService = (state: CabinetState, request: Pick<ServiceRequest, 'apt'>) =>
  syncServiceMirror(state, request.apt);

// commitChange для отгруженного комплекта: заявка origin «Интегратор», место «Стенд».
export function openLinkedServiceRequest(
  state: CabinetState,
  {
    rowId,
    workId,
    problem,
    actorId,
    actorName,
    at,
  }: {
    rowId: string;
    workId: string | null;
    problem?: string;
    actorId: string;
    actorName?: string;
    at: string;
  },
) {
  const row = state.rows.find((item) => item.id === rowId);
  if (!row?.shipped)
    throw new LinkedServiceError(
      'NOT_SHIPPED',
      'Сервис доступен только для отгруженного комплекта',
    );
  if (serviceOpenFor(row, state.services || [])) {
    throw new LinkedServiceError('SERVICE_ALREADY_OPEN', 'По квартире уже есть открытый сервис');
  }
  const sequence = Number.isSafeInteger(state.serviceSequence) ? state.serviceSequence! + 1 : 101;
  const request: ServiceRequest = {
    id: `SRV-${sequence}`,
    kind: 'request',
    apt: rowId,
    status: serviceStatuses.pending,
    origin: 'Интегратор',
    by: actorId,
    byName: actorName || actorId,
    at,
    problem,
    place: 'Стенд',
    worker: row.worker || null,
    managed: false,
    workId,
  };
  state.services = [...(state.services || []), request];
  state.serviceSequence = sequence;
  mirrorLinkedService(state, request);
  return request;
}

// startChangeWork: «Подтверждена» → «Работы начаты», исполнитель – стартующий наладчик.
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
