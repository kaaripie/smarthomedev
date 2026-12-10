import { safePointReason } from '../api/pairing-pause.mjs';
// Чистые правила сервисных заявок по отгруженным комплектам (UC-18).
// Эталон – прототип v8.12: requestServiceBlocker, commitServiceRequest, canDecideService,
// decideService, withdrawServiceRequest, startServiceWork, serviceCompletionBlocker,
// commitServiceCompletion, serviceStatusLabel, isOpenService.
import { activeChange, configuration, pendingVersionDecision } from '../template-versions.mjs';
import { activeApartment } from '../api/work-session.mjs';

export const SERVICE_TEXT_MAX = 4000;
export const servicePlaces = Object.freeze(['Стенд', 'Квартира']);
export const serviceStatuses = Object.freeze({
  pending: 'На подтверждении',
  approved: 'Подтверждена',
  started: 'Работы начаты',
  done: 'Завершена',
  rejected: 'Отклонена',
  withdrawn: 'Отозвана',
});
const closedStatuses = ['Закрыто', 'Отозвано', 'Завершена', 'Отклонена', 'Отозвана'];
export const isOpenServiceRequest = (request) =>
  Boolean(request) && !closedStatuses.includes(request.status);

const statusLabels = {
  'Работы начаты': 'Исполняется',
  Подтверждена: 'Одобрена',
  'На подтверждении': 'Создана',
  Создано: 'Ожидает начала работ',
};
export const serviceStatusLabel = (status, paused = false) =>
  status === serviceStatuses.started && paused ? 'Пауза' : statusLabels[status] || status;

export const developerRoles = Object.freeze(['dev', 'manager']);
export const sideOf = (role) => (developerRoles.includes(role) ? 'developer' : 'integrator');
export const originOf = (role) => (sideOf(role) === 'developer' ? 'Застройщик' : 'Интегратор');

export const serviceTexts = Object.freeze({
  noAccess: 'Нет доступа',
  outOfScope: 'Квартира недоступна в вашей области просмотра.',
  createForbidden:
    'Передать в сервис могут администратор, инженер и РП застройщика или интегратора',
  noProblem: 'Укажите, что нужно сделать',
  noPlace: 'Выберите место выполнения работ',
  created: 'Заявка передана на подтверждение',
  decisionForbidden: 'Решение по заявке недоступно',
  noRejectReason: 'Укажите обоснование отклонения',
  approved: 'Заявка подтверждена',
  rejected: 'Заявка отклонена',
  withdrawForbidden: 'Отозвать заявку может только автор до решения',
  notStartable: 'Начать работу может назначенный наладчик после подтверждения заявки',
  linkedToUpdate: 'Работы начинаются кнопкой «Начать работу по обновлению».',
  pauseOther: (number) => `Сначала приостановите квартиру ${number}`,
  unavailable: 'Сервис недоступен',
  noCompletion: 'Опишите выполненные работы',
  completed: 'Сервис завершён, комплект снова готов',
  statusChanged: 'Статус заявки изменился. Обновите данные.',
  tooLong: `Не длиннее ${SERVICE_TEXT_MAX} символов`,
  awaitingIntegrator: 'РП или администратор интегратора',
  awaitingDeveloper: 'РП застройщика',
  legacyOpen:
    'Сервис отмечен в сохранённых данных до переноса, записи заявки нет: автор, решение и исполнитель неизвестны. Действия по сервису недоступны.',
});

// requestServiceBlocker: порядок важен, первая причина побеждает.
export const createBlockerTexts = Object.freeze({
  FORBIDDEN: serviceTexts.createForbidden,
  NOT_SHIPPED: 'Сервис доступен только для отгруженного комплекта',
  RESIDENT_ACCEPTED: 'Проект принят жителем',
  SERVICE_ALREADY_OPEN: 'По квартире уже есть открытый сервис',
  KIT_NOT_READY: 'Сервис можно оформить только для готового комплекта',
});

// serviceCompletionBlocker
export const completionBlockerTexts = Object.freeze({
  VERSION_PENDING: 'Сначала инженер должен принять решение по версии',
  SERVICE_NOT_IN_WORK: 'Сервис не в работе',
  NOT_ASSIGNED_WORKER: 'Завершить может назначенный наладчик',
  NOT_SAFE_POINT: 'Дождитесь безопасной остановки',
  STEPS_NOT_CONFIRMED: 'Сначала повторно подтвердите затронутые шаги наладки',
  CHECKS_FAILED: 'Есть непройденные проверки',
  EXTRA_DEVICES: 'Уберите лишние устройства',
});

export const canCreateServiceRole = (role) => ['admin', 'rp', 'engineer', 'dev'].includes(role);
export const canReadServiceRole = (role) =>
  ['admin', 'rp', 'engineer', 'tech', 'dev', 'manager'].includes(role);

// Открытая заявка квартиры. Сохранённый до переноса флаг row.service или контекст
// row.workCase(kind 'service') без записи заявки – «наследие»: считается открытым сервисом
// (fail closed), но фактов о нём (автор, решение, исполнитель) не выдумываем.
export const openRequestFor = (row, services = []) =>
  services.find(
    (item) => item.apt === row.id && item.kind === 'request' && isOpenServiceRequest(item),
  ) || null;
export const legacyServiceOpen = (row, services = []) =>
  !openRequestFor(row, services) &&
  (row.service === true || (row.workCase?.kind === 'service' && !row.workCase.serviceId));
export const serviceOpenFor = (row, services = []) =>
  Boolean(openRequestFor(row, services)) || legacyServiceOpen(row, services);

// Статус контекста работ (row.workCase) для модулей сборки и реестра: «В работе» –
// общий признак активного сервиса (work-session.activeApartment, assembly_finish).
const caseStatuses = {
  [serviceStatuses.pending]: 'На подтверждении',
  [serviceStatuses.approved]: 'Подтверждена',
  [serviceStatuses.started]: 'В работе',
};

// Единственное место, где заявка отражается в строке квартиры. Источник истины – state.services;
// row.service и row.workCase – производные зеркала. Наследие без заявки не трогаем.
export function syncServiceMirror(state, rowId) {
  const row = state.rows.find((item) => item.id === rowId);
  if (!row) return;
  const open = openRequestFor(row, state.services || []);
  if (open) {
    row.service = true;
    const linked = open.workId && row.workCase?.workId === open.workId ? row.workCase : null;
    row.workCase = {
      ...(linked || {}),
      id: linked?.id || `wc-${open.workId || open.id}`,
      obj: row.obj,
      rowId: row.id,
      workId: open.workId || null,
      kind: 'service',
      serviceId: open.id,
      status: caseStatuses[open.status],
      workerId: row.worker || null,
      requiresRepack: false,
    };
    return;
  }
  if (row.workCase?.kind === 'service' && row.workCase.serviceId) delete row.workCase;
  // Флаг принадлежит заявкам, если по квартире они есть; иначе это наследие – не трогаем.
  if ((state.services || []).some((item) => item.apt === row.id)) delete row.service;
}

// reason(a,'worker') прототипа для квартиры с открытой заявкой (newServiceFor): назначение и
// смена наладчика разрешены в безопасной точке. null – заявки нет, действуют общие правила ЛК.
export function serviceWorkerAssignmentReason(row, services = []) {
  const open = openRequestFor(row, services);
  if (!open || row.resident) return null;
  if (safePointReason(null, row)) return safePointReason(null, row);
  if (open.status === serviceStatuses.started && row.started && !row.paused) {
    return 'Сначала безопасная пауза';
  }
  return '';
}
export const canAssignServiceWorkerRole = (role) => ['engineer', 'rp', 'admin'].includes(role);

// Порт для resident: (row, state) → открыт ли сервис (заявка или наследие).
export const serviceOpenInState = (row, state) => serviceOpenFor(row, state?.services || []);

// Блокер нового приглашения жителя (resident): открытая заявка или наследие – fail closed.
export function serviceInviteBlocker(row, state) {
  return serviceOpenFor(row, state.services || [])
    ? { reason: 'SERVICE_OPEN', message: 'Сначала закройте или отзовите сервисное обращение' }
    : null;
}

function safePending(row, templates) {
  try {
    return Boolean(pendingVersionDecision(row, templates));
  } catch {
    return true;
  }
}

const failures = (row) =>
  Array.isArray(row.workflow?.failures)
    ? row.workflow.failures.length
    : Object.keys(row.workflow?.failures || {}).length;

// apartmentFullyReady
export function kitFullyReady(row, { templates = [], services = [] } = {}) {
  return Boolean(
    row.sealed &&
      configuration(row, templates) &&
      !serviceOpenFor(row, services) &&
      !activeChange(row) &&
      !safePending(row, templates) &&
      !row.problem &&
      !safePointReason(null, row) &&
      !(row.started && !row.paused) &&
      !failures(row),
  );
}

export function createServiceBlocker(row, role, context) {
  if (!canCreateServiceRole(role)) return 'FORBIDDEN';
  if (!row.shipped) return 'NOT_SHIPPED';
  if (row.resident) return 'RESIDENT_ACCEPTED';
  if (serviceOpenFor(row, context.services)) return 'SERVICE_ALREADY_OPEN';
  if (!kitFullyReady(row, context)) return 'KIT_NOT_READY';
  return '';
}

const text = (value) => typeof value === 'string' && Boolean(value.trim());

export function validateServiceRequest({ problem, place } = {}) {
  if (!text(problem)) return { field: 'problem', message: serviceTexts.noProblem };
  if (problem.length > SERVICE_TEXT_MAX) return { field: 'problem', message: serviceTexts.tooLong };
  if (!servicePlaces.includes(place)) return { field: 'place', message: serviceTexts.noPlace };
  return null;
}

// canDecideService: только «На подтверждении», решает вторая сторона.
export function canDecideService(request, role) {
  if (!request || request.kind !== 'request' || request.status !== serviceStatuses.pending) {
    return false;
  }
  if (request.origin === 'Застройщик') return ['admin', 'rp'].includes(role);
  if (request.origin === 'Интегратор') return role === 'dev';
  return false;
}

export const awaitingDecisionFrom = (request) =>
  request?.status !== serviceStatuses.pending
    ? null
    : request.origin === 'Застройщик'
      ? 'integrator'
      : 'developer';

export const canWithdrawService = (request, actorId) =>
  Boolean(request) && request.status === serviceStatuses.pending && request.by === actorId;

const hasRole = (session, role) =>
  session.role === role || (Array.isArray(session.roles) && session.roles.includes(role));
export const assignedWorker = (row, session) =>
  hasRole(session, 'tech') && Boolean(row.worker) && row.worker === session.actorId;

// «Одна активная квартира у наладчика» – общее правило ЛК (api/work-session.activeApartment):
// обычная сборка (pending или начата без паузы) либо сервис в работе (workCase «В работе»).
export const otherActiveApartment = (state, row, actorId) =>
  activeApartment(state, actorId, row.id) || null;

export function startServiceBlocker(request, row, session, context) {
  if (
    !request ||
    request.status !== serviceStatuses.approved ||
    !assignedWorker(row, session) ||
    safePointReason(context, row)
  ) {
    return { reason: 'NOT_STARTABLE', message: serviceTexts.notStartable };
  }
  if (request.workId) return { reason: 'LINKED_TO_UPDATE', message: serviceTexts.linkedToUpdate };
  if (safePending(row, context.templates || []))
    return { reason: 'VERSION_PENDING', message: completionBlockerTexts.VERSION_PENDING };
  const other = otherActiveApartment(context, row, session.actorId);
  if (other) {
    return {
      reason: 'WORKER_HAS_ACTIVE_APARTMENT',
      message: serviceTexts.pauseOther(other.number),
      details: { apartmentNumber: other.number },
    };
  }
  return null;
}

// Проверки мастера наладки принадлежат assembly_finish/assembly_flow
// (assemblyCompletionBlocker(row, state) из assembly_finish/completion.mjs). Пока она не
// подключена, закрытие сервиса запрещено: без доказательств повторно выполненных шагов
// нельзя утверждать, что комплект снова готов (fail closed).
export const defaultAssemblyCompletionBlocker = () => 'STEPS_NOT_CONFIRMED';
const completionReasons = ['', 'STEPS_NOT_CONFIRMED', 'CHECKS_FAILED', 'EXTRA_DEVICES'];

export function completionBlocker(
  request,
  row,
  session,
  assemblyBlocker = defaultAssemblyCompletionBlocker,
  state = null,
) {
  if (!request || request.status !== serviceStatuses.started) return 'SERVICE_NOT_IN_WORK';
  if (!assignedWorker(row, session)) return 'NOT_ASSIGNED_WORKER';
  // Текущее назначение: строка, зеркало workCase этой заявки и сессия согласованы; при
  // противоречии — fail closed. Исторический упаковщик (packing.done.by) сюда не входит.
  const work = row.workCase;
  if (
    !work ||
    work.kind !== 'service' ||
    work.serviceId !== request.id ||
    work.workerId !== row.worker ||
    // Исполнитель заявки — обязательное поле начатой заявки: записывается при старте и штатном
    // переназначении. Отсутствие, null или чужой — fail closed (на чтении не исправляется).
    request.worker !== row.worker
  )
    return 'NOT_ASSIGNED_WORKER';
  if (safePointReason(state, row)) return 'NOT_SAFE_POINT';
  if (row.paused) return 'SERVICE_NOT_IN_WORK';
  if (safePending(row, state?.templates || [])) return 'VERSION_PENDING';
  if (
    request.workId &&
    (row.changeWork?.id !== request.workId ||
      row.changeWork.status !== 'Применена' ||
      !row.changeWork.technicalComplete ||
      row.changeWork.nextTarget)
  )
    return 'STEPS_NOT_CONFIRMED';
  let reason;
  try {
    reason = assemblyBlocker(row, state, { request });
  } catch {
    reason = 'STEPS_NOT_CONFIRMED';
  }
  // Разрешение – только явная пустая строка; неизвестный ответ проверки – запрет.
  return typeof reason === 'string' && completionReasons.includes(reason)
    ? reason
    : 'STEPS_NOT_CONFIRMED';
}

export function validateText(value, message) {
  if (!text(value)) return message;
  if (value.length > SERVICE_TEXT_MAX) return serviceTexts.tooLong;
  return '';
}
