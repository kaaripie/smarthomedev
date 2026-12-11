import type {
  CabinetState,
  Role,
  Row,
  ServiceRequest,
  Session,
  Template,
} from '../types/domain.ts';
import { safePointReason } from '../api/pairing-pause.ts';
// Чистые правила сервисных заявок по отгруженным комплектам (UC-18).
// Эталон – прототип v8.12: requestServiceBlocker, commitServiceRequest, canDecideService,
// decideService, withdrawServiceRequest, startServiceWork, serviceCompletionBlocker,
// commitServiceCompletion, serviceStatusLabel, isOpenService.
import { activeChange, configuration, pendingVersionDecision } from '../template-versions.ts';

export const SERVICE_TEXT_MAX = 4000;
export const servicePlaces: readonly string[] = Object.freeze(['Стенд', 'Квартира']);
export const serviceStatuses: Readonly<
  Record<'pending' | 'approved' | 'started' | 'done' | 'rejected' | 'withdrawn', string>
> = Object.freeze({
  pending: 'На подтверждении',
  approved: 'Подтверждена',
  started: 'Работы начаты',
  done: 'Завершена',
  rejected: 'Отклонена',
  withdrawn: 'Отозвана',
});
const closedStatuses = ['Закрыто', 'Отозвано', 'Завершена', 'Отклонена', 'Отозвана'];
export const isOpenServiceRequest = (request: Pick<ServiceRequest, 'status'> | null | undefined) =>
  Boolean(request) && !closedStatuses.includes(request!.status);

const statusLabels: Record<string, string> = {
  'Работы начаты': 'Исполняется',
  Подтверждена: 'Одобрена',
  'На подтверждении': 'Создана',
  Создано: 'Ожидает начала работ',
};
export const serviceStatusLabel = (status: string, paused = false) =>
  status === serviceStatuses.started && paused ? 'Пауза' : statusLabels[status] || status;

export const developerRoles: readonly Role[] = Object.freeze(['dev', 'manager']);
export const sideOf = (role: Role) => (developerRoles.includes(role) ? 'developer' : 'integrator');
export const originOf = (role: Role) =>
  sideOf(role) === 'developer' ? 'Застройщик' : 'Интегратор';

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

export const canCreateServiceRole = (role: Role) =>
  ['admin', 'rp', 'engineer', 'dev'].includes(role);
export const canReadServiceRole = (role: Role) =>
  ['admin', 'rp', 'engineer', 'tech', 'dev', 'manager'].includes(role);

// Открытая заявка квартиры. Сохранённый до переноса флаг row.service или контекст
// row.workCase(kind 'service') без записи заявки – «наследие»: считается открытым сервисом
// (fail closed), но фактов о нём (автор, решение, исполнитель) не выдумываем.
export const openRequestFor = (row: Row, services: ServiceRequest[] = []) =>
  services.find(
    (item) => item.apt === row.id && item.kind === 'request' && isOpenServiceRequest(item),
  ) || null;
export const legacyServiceOpen = (row: Row, services: ServiceRequest[] = []) =>
  !openRequestFor(row, services) &&
  (row.service === true || (row.workCase?.kind === 'service' && !row.workCase.serviceId));
export const serviceOpenFor = (row: Row, services: ServiceRequest[] = []) =>
  Boolean(openRequestFor(row, services)) || legacyServiceOpen(row, services);

// Статус контекста работ (row.workCase) для модулей сборки и реестра: «В работе» –
// общий признак активного сервиса (work-session.activeApartment, assembly_finish).
const caseStatuses: Record<string, string> = {
  [serviceStatuses.pending]: 'На подтверждении',
  [serviceStatuses.approved]: 'Подтверждена',
  [serviceStatuses.started]: 'В работе',
};

// Единственное место, где заявка отражается в строке квартиры. Источник истины – state.services;
// row.service и row.workCase – производные зеркала. Наследие без заявки не трогаем.
export function syncServiceMirror(state: CabinetState, rowId: string) {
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
export function serviceWorkerAssignmentReason(row: Row, services: ServiceRequest[] = []) {
  const open = openRequestFor(row, services);
  if (!open || row.resident) return null;
  if (safePointReason(null, row)) return safePointReason(null, row);
  if (open.status === serviceStatuses.started && row.started && !row.paused) {
    return 'Сначала безопасная пауза';
  }
  return '';
}
export const canAssignServiceWorkerRole = (role: Role) =>
  ['engineer', 'rp', 'admin'].includes(role);

// Порт для resident: (row, state) → открыт ли сервис (заявка или наследие).
export const serviceOpenInState = (row: Row, state: CabinetState) =>
  serviceOpenFor(row, state?.services || []);

// Блокер нового приглашения жителя (resident): открытая заявка или наследие – fail closed.
export function serviceInviteBlocker(row: Row, state: CabinetState) {
  return serviceOpenFor(row, state.services || [])
    ? { reason: 'SERVICE_OPEN', message: 'Сначала закройте или отзовите сервисное обращение' }
    : null;
}

function safePending(row: Row, templates: Template[]) {
  try {
    return Boolean(pendingVersionDecision(row, templates));
  } catch {
    return true;
  }
}

const failures = (row: Row) =>
  Array.isArray(row.workflow?.failures)
    ? (row.workflow!.failures as unknown[]).length
    : Object.keys(row.workflow?.failures || {}).length;

// apartmentFullyReady
export function kitFullyReady(
  row: Row,
  { templates = [], services = [] }: { templates?: Template[]; services?: ServiceRequest[] } = {},
) {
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

export function createServiceBlocker(
  row: Row,
  role: Role,
  context: { templates?: Template[]; services?: ServiceRequest[] },
) {
  if (!canCreateServiceRole(role)) return 'FORBIDDEN';
  if (!row.shipped) return 'NOT_SHIPPED';
  if (row.resident) return 'RESIDENT_ACCEPTED';
  if (serviceOpenFor(row, context.services)) return 'SERVICE_ALREADY_OPEN';
  if (!kitFullyReady(row, context)) return 'KIT_NOT_READY';
  return '';
}

const text = (value: unknown): value is string =>
  typeof value === 'string' && Boolean(value.trim());

export function validateServiceRequest({
  problem,
  place,
}: { problem?: unknown; place?: unknown } = {}) {
  if (!text(problem)) return { field: 'problem', message: serviceTexts.noProblem };
  if ((problem as string).length > SERVICE_TEXT_MAX)
    return { field: 'problem', message: serviceTexts.tooLong };
  if (!servicePlaces.includes(place as string))
    return { field: 'place', message: serviceTexts.noPlace };
  return null;
}

// canDecideService: только «На подтверждении», решает вторая сторона.
export function canDecideService(request: ServiceRequest | null | undefined, role: Role) {
  if (!request || request.kind !== 'request' || request.status !== serviceStatuses.pending) {
    return false;
  }
  if (request.origin === 'Застройщик') return ['admin', 'rp'].includes(role);
  if (request.origin === 'Интегратор') return role === 'dev';
  return false;
}

export const awaitingDecisionFrom = (request: ServiceRequest | null | undefined) =>
  request?.status !== serviceStatuses.pending
    ? null
    : request!.origin === 'Застройщик'
      ? 'integrator'
      : 'developer';

export const canWithdrawService = (request: ServiceRequest | null | undefined, actorId: string) =>
  Boolean(request) && request!.status === serviceStatuses.pending && request!.by === actorId;

/** Сессия для проверки роли: основная роль и дополнительные роли сотрудника. */
type RoleSession = Pick<Session, 'role' | 'actorId'> & { roles?: readonly Role[] };

const hasRole = (session: RoleSession, role: Role) =>
  session.role === role || (Array.isArray(session.roles) && session.roles.includes(role));
export const assignedWorker = (row: Row, session: RoleSession) =>
  hasRole(session, 'tech') && Boolean(row.worker) && row.worker === session.actorId;

/** Причина отказа startServiceWork: reason, текст и details – какая проверка не прошла. */
export interface StartServiceBlocker {
  reason: 'NOT_STARTABLE' | 'LINKED_TO_UPDATE' | 'VERSION_PENDING';
  message: string;
  details: {
    check: 'request' | 'status' | 'worker' | 'safePoint' | 'linkedWork' | 'versionDecision';
    status?: string | null;
    workId?: string;
  };
}

export function startServiceBlocker(
  request: ServiceRequest | null | undefined,
  row: Row,
  session: RoleSession,
  context: Pick<CabinetState, 'pairingSearches' | 'templates'>,
): StartServiceBlocker | null {
  const notStartable = (check: StartServiceBlocker['details']['check']): StartServiceBlocker => ({
    reason: 'NOT_STARTABLE',
    message: serviceTexts.notStartable,
    details: { check, status: request?.status ?? null },
  });
  if (!request) return notStartable('request');
  if (request.status !== serviceStatuses.approved) return notStartable('status');
  if (!assignedWorker(row, session)) return notStartable('worker');
  if (safePointReason(context, row)) return notStartable('safePoint');
  if (request.workId)
    return {
      reason: 'LINKED_TO_UPDATE',
      message: serviceTexts.linkedToUpdate,
      details: { check: 'linkedWork', workId: request.workId },
    };
  if (safePending(row, context.templates || []))
    return {
      reason: 'VERSION_PENDING',
      message: completionBlockerTexts.VERSION_PENDING,
      details: { check: 'versionDecision' },
    };
  return null;
}

// Проверки мастера наладки принадлежат assembly_finish/assembly_flow
// (assemblyCompletionBlocker(row, state) из assembly_finish/completion.ts). Пока она не
// подключена, закрытие сервиса запрещено: без доказательств повторно выполненных шагов
// нельзя утверждать, что комплект снова готов (fail closed).
export const defaultAssemblyCompletionBlocker = () => 'STEPS_NOT_CONFIRMED';
const completionReasons = ['', 'STEPS_NOT_CONFIRMED', 'CHECKS_FAILED', 'EXTRA_DEVICES'];

/** Проверка мастера наладки перед закрытием сервиса; '' – разрешено. */
export type AssemblyCompletionBlocker = (
  row: Row,
  state: CabinetState | null,
  context: { request: ServiceRequest },
) => unknown;

export function completionBlocker(
  request: ServiceRequest | null | undefined,
  row: Row,
  session: RoleSession,
  assemblyBlocker: AssemblyCompletionBlocker = defaultAssemblyCompletionBlocker,
  state: CabinetState | null = null,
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
      row.changeWork!.status !== 'Применена' ||
      !row.changeWork!.technicalComplete ||
      row.changeWork!.nextTarget)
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

export function validateText(value: unknown, message: string) {
  if (!text(value)) return message;
  if ((value as string).length > SERVICE_TEXT_MAX) return serviceTexts.tooLong;
  return '';
}
