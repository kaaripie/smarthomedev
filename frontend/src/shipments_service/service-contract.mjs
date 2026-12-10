// Строгий клиентский контракт ответов UC-18 (getApartmentService и команды сервиса) для
// HTTP-транспорта кабинета. Сервер обязан фильтровать область сам; клиент, как для реестра и
// архива, не принимает ответ чужой области, лишние/вложенные операционные поля и действия,
// не положенные роли сессии. Любое расхождение — false (fail closed → CONTRACT).
import {
  completionBlockerTexts,
  createBlockerTexts,
  developerRoles,
  isOpenServiceRequest,
  originOf,
  serviceStatusLabel,
  serviceStatuses,
  sideOf,
} from './service-rules.mjs';

const record = (value) =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);
const text = (value) => typeof value === 'string' && Boolean(value.trim());
const textOrNull = (value) => value === null || typeof value === 'string';
const revision = (value) => Number.isSafeInteger(value) && value >= 0;
const exactKeys = (value, keys) =>
  record(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));
const keysWithin = (value, keys) =>
  record(value) && Object.keys(value).every((key) => keys.includes(key));

export const SERVICE_VIEW_KEYS = Object.freeze([
  'revision',
  'actorId',
  'role',
  'objectId',
  'apartmentId',
  'apartmentNumber',
  'shipped',
  'open',
  'legacyServiceOpen',
  'history',
  'actions',
  'author',
]);
export const SERVICE_REQUEST_KEYS = Object.freeze([
  'id',
  'objectId',
  'apartmentId',
  'apartmentNumber',
  'status',
  'statusLabel',
  'origin',
  'author',
  'at',
  'problem',
  'place',
  'worker',
  'linkedWorkId',
  'decision',
  'startedAt',
  'completion',
  'completedAt',
  'withdrawnAt',
  'paused',
  'awaitingDecisionFrom',
  'allowedActions',
  'blockers',
]);
const ACTIONS = [
  'approve',
  'reject',
  'withdraw',
  'assignWorker',
  'start',
  'complete',
  'pause',
  'resume',
];
const STATUSES = [...Object.values(serviceStatuses), 'Закрыто', 'Отозвано'];
const ORIGINS = ['Застройщик', 'Интегратор'];
const START_REASONS = [
  'NOT_STARTABLE',
  'LINKED_TO_UPDATE',
  'WORKER_HAS_ACTIVE_APARTMENT',
  'VERSION_PENDING',
];
const COMMAND_RESULT_KEYS = ['revision', 'actorId', 'role', 'request', 'message'];

const person = (value) =>
  value === null || (exactKeys(value, ['id', 'name']) && text(value.id) && text(value.name));
const number = (value) => text(value) || Number.isFinite(value);

function blocker(value, reasons, details = []) {
  if (!keysWithin(value, ['reason', 'message', 'details'])) return false;
  if (!reasons.includes(value.reason) || !text(value.message)) return false;
  if (value.details === undefined) return true;
  return (
    details.length > 0 &&
    keysWithin(value.details, details) &&
    Object.values(value.details).every(number)
  );
}

function decision(value) {
  if (value === null) return true;
  return (
    exactKeys(value, ['result', 'by', 'at', 'comment']) &&
    text(value.result) &&
    person(value.by) &&
    textOrNull(value.at) &&
    typeof value.comment === 'string'
  );
}

// Права на действие считаются от роли/личности сессии, а не от ответа сервера.
function actionAllowedFor(action, item, session) {
  const external = developerRoles.includes(session.role);
  const ownWorker = !external && item.worker?.id === session.actorId;
  switch (action) {
    case 'approve':
    case 'reject':
      return (
        item.status === serviceStatuses.pending &&
        (item.origin === 'Застройщик'
          ? ['admin', 'rp'].includes(session.role)
          : session.role === 'dev')
      );
    case 'withdraw':
      return item.status === serviceStatuses.pending && item.author?.id === session.actorId;
    case 'assignWorker':
      return ['engineer', 'rp', 'admin'].includes(session.role);
    case 'start':
      return item.status === serviceStatuses.approved && ownWorker && item.linkedWorkId === null;
    case 'complete':
      return item.status === serviceStatuses.started && ownWorker;
    case 'pause':
    case 'resume':
      return (
        item.status === serviceStatuses.started &&
        (ownWorker || (action === 'pause' && ['rp', 'engineer'].includes(session.role))) &&
        item.paused === (action === 'resume')
      );
    default:
      return false;
  }
}

export function serviceRequestMatches(item, expected, session) {
  if (
    !exactKeys(
      item,
      item && Object.hasOwn(item, 'workTypes')
        ? [...SERVICE_REQUEST_KEYS, 'workTypes']
        : SERVICE_REQUEST_KEYS,
    )
  )
    return false;
  if (
    item.workTypes !== undefined &&
    (!Array.isArray(item.workTypes) ||
      !item.workTypes.length ||
      item.workTypes.some((t) => !['По шаблону', 'Сервисные'].includes(t)))
  )
    return false;
  if (
    !text(item.id) ||
    item.objectId !== expected.objectId ||
    (expected.apartmentId !== undefined && item.apartmentId !== expected.apartmentId) ||
    !text(item.apartmentId) ||
    (expected.apartmentNumber !== undefined && item.apartmentNumber !== expected.apartmentNumber) ||
    !number(item.apartmentNumber) ||
    !STATUSES.includes(item.status) ||
    item.statusLabel !== serviceStatusLabel(item.status, item.paused) ||
    !ORIGINS.includes(item.origin) ||
    !person(item.author) ||
    !text(item.at) ||
    typeof item.problem !== 'string' ||
    typeof item.place !== 'string' ||
    !person(item.worker) ||
    !textOrNull(item.linkedWorkId) ||
    !decision(item.decision) ||
    !textOrNull(item.startedAt) ||
    !textOrNull(item.completion) ||
    !textOrNull(item.completedAt) ||
    !textOrNull(item.withdrawnAt) ||
    typeof item.paused !== 'boolean' ||
    (item.paused && item.status !== serviceStatuses.started) ||
    item.awaitingDecisionFrom !==
      (item.status !== serviceStatuses.pending
        ? null
        : item.origin === 'Застройщик'
          ? 'integrator'
          : 'developer') ||
    !Array.isArray(item.allowedActions) ||
    new Set(item.allowedActions).size !== item.allowedActions.length ||
    !keysWithin(item.blockers, ['start', 'complete', 'pause', 'resume'])
  ) {
    return false;
  }
  const open = isOpenServiceRequest(item);
  if (!open && (item.allowedActions.length || Object.keys(item.blockers).length)) return false;
  if (
    item.allowedActions.some(
      (action) => !ACTIONS.includes(action) || !actionAllowedFor(action, item, session),
    ) ||
    item.allowedActions.includes('approve') !== item.allowedActions.includes('reject')
  ) {
    return false;
  }
  const { start, complete, pause, resume } = item.blockers;
  if (start !== undefined) {
    if (!item.allowedActions.includes('start')) return false;
    if (
      !blocker(
        start,
        START_REASONS,
        start.reason === 'WORKER_HAS_ACTIVE_APARTMENT' ? ['apartmentNumber'] : [],
      )
    )
      return false;
  }
  if (complete !== undefined) {
    if (!item.allowedActions.includes('complete')) return false;
    if (!blocker(complete, Object.keys(completionBlockerTexts))) return false;
  }
  for (const [action, value] of [
    ['pause', pause],
    ['resume', resume],
  ]) {
    if (value === undefined) continue;
    // Пауза/возобновление: либо разрешено, либо причина — не одновременно.
    if (item.allowedActions.includes(action) || !actionAllowedFor(action, item, session))
      return false;
    if (!blocker(value, ['WORK_SESSION'])) return false;
  }
  return true;
}

/** getApartmentService: ответ только запрошенной квартиры объекта сессии, без лишних полей. */
export function serviceViewMatches(body, payload, session) {
  if (!exactKeys(body, SERVICE_VIEW_KEYS) || !record(session)) return false;
  const external = developerRoles.includes(session.role);
  if (
    !revision(body.revision) ||
    !text(session.actorId) ||
    body.actorId !== session.actorId ||
    body.role !== session.role ||
    !text(payload?.objectId) ||
    body.objectId !== payload.objectId ||
    body.apartmentId !== payload.apartmentId ||
    !number(body.apartmentNumber) ||
    typeof body.shipped !== 'boolean' ||
    (external && body.shipped !== true) ||
    typeof body.legacyServiceOpen !== 'boolean' ||
    (body.legacyServiceOpen && body.open !== null) ||
    !Array.isArray(body.history)
  ) {
    return false;
  }
  const expected = {
    objectId: body.objectId,
    apartmentId: body.apartmentId,
    apartmentNumber: body.apartmentNumber,
  };
  if (body.open !== null) {
    if (!serviceRequestMatches(body.open, expected, session) || !isOpenServiceRequest(body.open))
      return false;
  }
  if (
    body.history.some(
      (item) => !serviceRequestMatches(item, expected, session) || isOpenServiceRequest(item),
    )
  ) {
    return false;
  }
  const ids = [body.open, ...body.history].filter(Boolean).map((item) => item.id);
  if (new Set(ids).size !== ids.length) return false;
  const actions = body.actions;
  if (!exactKeys(actions, ['requestService'])) return false;
  const request = actions.requestService;
  if (!exactKeys(request, ['allowed', 'blocker']) || typeof request.allowed !== 'boolean')
    return false;
  if (request.allowed) {
    if (request.blocker !== null || !['admin', 'rp', 'dev', 'engineer'].includes(session.role))
      return false;
    if (body.open !== null || body.legacyServiceOpen || !body.shipped) return false;
  } else if (
    !exactKeys(request.blocker, ['reason', 'message']) ||
    !blocker(request.blocker, Object.keys(createBlockerTexts))
  ) {
    return false;
  }
  const author = body.author;
  return (
    exactKeys(author, ['name', 'side', 'origin', 'decidedBy']) &&
    text(author.name) &&
    author.side === sideOf(session.role) &&
    author.origin === originOf(session.role) &&
    text(author.decidedBy)
  );
}

/** Команды сервиса: {revision, request, message}; заявка — та, о которой просили, в объекте запроса. */
export function serviceCommandMatches(name, body, payload, session) {
  if (!exactKeys(body, COMMAND_RESULT_KEYS) || !revision(body.revision)) return false;
  if (!record(session) || !text(session.actorId)) return false;
  if (body.actorId !== session.actorId || body.role !== session.role) return false;
  if (typeof body.message !== 'string' || !text(payload?.objectId)) return false;
  const expected =
    name === 'createServiceRequest'
      ? { objectId: payload.objectId, apartmentId: payload.apartmentId }
      : { objectId: payload.objectId };
  if (!serviceRequestMatches(body.request, expected, session)) return false;
  return name === 'createServiceRequest' || body.request.id === payload.requestId;
}
