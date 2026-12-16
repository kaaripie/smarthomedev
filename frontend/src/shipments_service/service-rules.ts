import type {
  CabinetState,
  Role,
  Row,
  ServiceRequest,
  Session,
  Template,
} from '../types/domain.ts';
import { safePointReason } from '../api/pairing-pause.ts';
// Чистые правила сервиса отгруженного комплекта (UC-18, Р-131): «Вернуть в работу» К9
// администратором, РП интегратора или инженером, работа как сборка без «Упаковки»,
// «Завершить сервис» с комментарием. Заявок, согласования, отклонения и отзыва нет.
import { activeChange, configuration, pendingVersionDecision } from '../template-versions.ts';

export const SERVICE_TEXT_MAX = 4000;
export { serviceStatuses, serviceStatusLabel } from './service-status.ts';
import { serviceStatuses } from './service-status.ts';
const closedStatuses = ['Закрыто', 'Завершена'];
export const isOpenServiceRequest = (request: Pick<ServiceRequest, 'status'> | null | undefined) =>
  Boolean(request) && !closedStatuses.includes(request!.status);

export const developerRoles: readonly Role[] = Object.freeze(['dev', 'manager']);
export const sideOf = (role: Role) => (developerRoles.includes(role) ? 'developer' : 'integrator');

export const serviceTexts = Object.freeze({
  noAccess: 'Нет доступа',
  outOfScope: 'Квартира недоступна в вашей области просмотра.',
  createForbidden:
    'Вернуть отгруженный комплект в работу может администратор, РП интегратора или инженер',
  noProblem: 'Опишите работы',
  unavailable: 'Сервис недоступен',
  noCompletion: 'Опишите выполненные работы',
  completed: 'Сервис завершён, комплект снова готов',
  statusChanged: 'Статус сервиса изменился. Обновите данные.',
  tooLong: `Не длиннее ${SERVICE_TEXT_MAX} символов`,
  legacyOpen:
    'Сервис отмечен в сохранённых данных до переноса, записи сервиса нет: автор и исполнитель неизвестны. Действия по сервису недоступны.',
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

export const canCreateServiceRole = (role: Role) => ['admin', 'rp', 'engineer'].includes(role);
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
    ? { reason: 'SERVICE_OPEN', message: 'Сначала завершите сервис' }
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

/** Сессия для проверки роли: основная роль и дополнительные роли сотрудника. */
type RoleSession = Pick<Session, 'role' | 'actorId'> & { roles?: readonly Role[] };

const hasRole = (session: RoleSession, role: Role) =>
  session.role === role || (Array.isArray(session.roles) && session.roles.includes(role));
export const assignedWorker = (row: Row, session: RoleSession) =>
  hasRole(session, 'tech') && Boolean(row.worker) && row.worker === session.actorId;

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

/**
 * Р-131: «Вернуть в работу» отгруженного комплекта сразу открывает начатый сервис –
 * запись в state.services «Работы начаты» с инициатором, описанием, этапом и наладчиком.
 * Мутирует черновик состояния команды; проверки прав и Р-131 – у вызывающего.
 */
export function openStartedService(
  state: CabinetState,
  row: Row,
  fields: {
    by: string;
    byName: string;
    problem: string;
    stage: string;
    worker: string;
    at: string;
  },
) {
  const sequence = Number.isSafeInteger(state.serviceSequence) ? state.serviceSequence! + 1 : 101;
  const item: ServiceRequest = {
    id: `SRV-${sequence}`,
    kind: 'request',
    apt: row.id,
    status: serviceStatuses.started,
    origin: 'Интегратор',
    by: fields.by,
    byName: fields.byName,
    at: fields.at,
    problem: fields.problem,
    stage: fields.stage,
    worker: fields.worker,
    initialWorker: fields.worker,
    startedAt: fields.at,
    startedBy: fields.by,
    managed: false,
  };
  state.services = [...(state.services || []), item];
  state.serviceSequence = sequence;
  syncServiceMirror(state, row.id);
  return item;
}
