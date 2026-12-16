// Сервис отгруженного комплекта (UC-18, Р-131): чтение для карточки и «Завершить сервис».
// Начало сервиса – «Вернуть в работу» К9 (returns/return-to-work.ts). Методы (session, input):
// session – только серверная (actorId, role, objectIds, displayName).
import type {
  ApiErrorClass,
  CabinetState,
  Role,
  Row,
  ServiceRequest,
  StoreDeps,
} from '../types/domain.ts';
import type { AssemblyCompletionBlocker } from './service-rules.ts';
import {
  canReadServiceRole,
  completionBlocker,
  completionBlockerTexts,
  createBlockerTexts,
  createServiceBlocker,
  defaultAssemblyCompletionBlocker,
  developerRoles,
  isOpenServiceRequest,
  serviceStatusLabel,
  serviceStatuses,
  serviceTexts,
  validateText,
  assignedWorker,
  legacyServiceOpen,
  syncServiceMirror,
  canAssignServiceWorkerRole,
  serviceWorkerAssignmentReason,
} from './service-rules.ts';
import { workSessionReason, serviceSessionReason } from '../api/work-session.ts';
import { captureReadyRecord } from '../archive/ready-record.ts';

const clone = <T>(value: T): T => structuredClone(value);

/** Серверная сессия сервиса: идентичность и область объектов от доверенного слоя. */
export interface ServiceSession {
  actorId: string;
  role: Role;
  roles?: Role[];
  objectIds: string[];
  displayName?: string;
}

/** Тело команд UC-18 (поля проверяются сервером). */
export interface ServiceInput {
  objectId?: unknown;
  apartmentId?: unknown;
  requestId?: unknown;
  completion?: unknown;
}

export interface ServiceDeps extends StoreDeps {
  ApiError: ApiErrorClass;
  now?: () => string;
  assemblyBlocker?: AssemblyCompletionBlocker;
  people?: Array<{ id: string; name: string }>;
}

function fail(ApiError: ApiErrorClass, code: string, message: string, extra = {}) {
  const error = new ApiError(code, message);
  Object.assign(error, extra);
  return error;
}

export function createServiceRequestService({
  read,
  save,
  ApiError,
  now = () => new Date().toISOString(),
  assemblyBlocker = defaultAssemblyCompletionBlocker,
  people = [],
}: ServiceDeps) {
  function actor(session: ServiceSession) {
    if (
      !session ||
      typeof session.actorId !== 'string' ||
      !session.actorId ||
      typeof session.role !== 'string' ||
      !Array.isArray(session.objectIds) ||
      session.objectIds.some((id: unknown) => typeof id !== 'string' || !id)
    ) {
      throw fail(ApiError, 'AUTH_REQUIRED', 'Требуется вход в систему');
    }
    if (!canReadServiceRole(session.role)) throw fail(ApiError, 'FORBIDDEN', serviceTexts.noAccess);
    return session;
  }

  // Квартира в области сессии: объект из серверного списка; застройщик – только отгруженные.
  function apartment(
    state: CabinetState,
    session: ServiceSession,
    { objectId, apartmentId }: ServiceInput,
  ) {
    if (typeof objectId !== 'string' || !session.objectIds.includes(objectId)) {
      throw fail(ApiError, 'NOT_FOUND', 'Объект не найден');
    }
    const row = state.rows.find((item) => item.id === apartmentId && item.obj === objectId);
    if (!row) throw fail(ApiError, 'NOT_FOUND', 'Квартира не найдена');
    if (developerRoles.includes(session.role) && !row.shipped) {
      throw fail(ApiError, 'FORBIDDEN', serviceTexts.outOfScope, { reason: 'OUT_OF_SCOPE' });
    }
    return row;
  }

  function request(
    state: CabinetState,
    session: ServiceSession,
    { objectId, requestId }: ServiceInput,
  ) {
    const found = (state.services || []).find((item) => item.id === requestId);
    if (!found) throw fail(ApiError, 'NOT_FOUND', 'Заявка не найдена');
    const row = apartment(state, session, { objectId, apartmentId: found.apt });
    // Архив жителя (row.resident): любые изменения по заявке запрещены (fail closed).
    if (row.resident) {
      throw fail(ApiError, 'CONFLICT', createBlockerTexts.RESIDENT_ACCEPTED, {
        reason: 'RESIDENT_ACCEPTED',
      });
    }
    return { found, row };
  }

  const context = (state: CabinetState) => ({
    rows: state.rows,
    pairingSearches: state.pairingSearches,
    templates: state.templates || [],
    services: state.services || [],
  });
  const person = (state: CabinetState, id: string) =>
    [...(state.people || []), ...people].find((item) => item.id === id) || null;
  const personDto = (state: CabinetState, id: string | null | undefined, name?: string) =>
    id ? { id, name: name || person(state, id)?.name || id } : null;

  function dto(state: CabinetState, item: ServiceRequest, row: Row, session: ServiceSession) {
    const allowed: string[] = [];
    const locked = Boolean(row.resident);
    if (
      !locked &&
      canAssignServiceWorkerRole(session.role) &&
      isOpenServiceRequest(item) &&
      serviceWorkerAssignmentReason(row, state.services || []) === ''
    ) {
      allowed.push('assignWorker');
    }
    const completeVisible =
      !locked && item.status === serviceStatuses.started && assignedWorker(row, session);
    const complete = completeVisible
      ? completionBlocker(item, row, session, assemblyBlocker, state)
      : '';
    if (completeVisible) allowed.push('complete');
    // Безопасная пауза/возобновление сервиса: тот же серверный предикат, что у команды.
    const inService = item.status === serviceStatuses.started && !locked;
    const sessionAction = row.paused ? 'resume' : 'pause';
    const sessionReason = inService
      ? sessionAction === 'pause' && ['rp', 'engineer'].includes(session.role)
        ? serviceSessionReason(state, row, session.actorId, sessionAction)
        : workSessionReason(state, row, session.actorId, sessionAction)
      : null;
    if (sessionReason === '') allowed.push(sessionAction);
    return {
      id: item.id,
      objectId: row.obj,
      apartmentId: item.apt,
      apartmentNumber: row.number,
      status: item.status,
      statusLabel: serviceStatusLabel(
        item.status,
        row.paused && item.status === serviceStatuses.started,
      ),
      author: personDto(state, item.by, item.byName),
      at: item.at,
      problem: item.problem,
      stage: item.stage || null,
      worker: personDto(state, row.worker || null),
      linkedWorkId: item.workId || null,
      startedAt: item.startedAt || null,
      completion: item.completion || null,
      completedAt: item.completedAt || null,
      paused: item.status === serviceStatuses.started && Boolean(row.paused),
      allowedActions: allowed,
      blockers: {
        ...(complete
          ? {
              complete: {
                reason: complete,
                message: completionBlockerTexts[complete as keyof typeof completionBlockerTexts],
              },
            }
          : {}),
        ...(inService && assignedWorker(row, session) && sessionReason
          ? { [sessionAction]: { reason: 'WORK_SESSION', message: sessionReason } }
          : {}),
      },
    };
  }

  function audit(state: CabinetState, session: Pick<ServiceSession, 'actorId'>, text: string) {
    state.audit = [{ who: session.actorId, at: now(), text }, ...(state.audit || [])];
  }
  function commit(state: CabinetState) {
    if (!Number.isSafeInteger(state.revision + 1)) {
      throw fail(ApiError, 'VALIDATION', 'Исчерпан счётчик ревизий');
    }
    state.revision++;
    save(state);
  }
  function result(
    state: CabinetState,
    item: ServiceRequest,
    row: Row,
    session: ServiceSession,
    message: string,
  ) {
    return {
      revision: state.revision,
      actorId: session.actorId,
      role: session.role,
      request: dto(state, item, row, session),
      message,
    };
  }

  return {
    // Состояние сервиса квартиры для баннера, истории и кнопки «Передать в сервис».
    async getApartmentService(session: ServiceSession, input: ServiceInput = {}) {
      actor(session);
      const state = clone(read());
      const row = apartment(state, session, input);
      const services = (state.services || []).filter((item) => item.apt === row.id);
      const open = services.find(isOpenServiceRequest) || null;
      const history = services
        .filter((item) => !isOpenServiceRequest(item))
        .sort((a, b) => String(b.at).localeCompare(String(a.at)));
      const blocker = createServiceBlocker(row, session.role, context(state));
      return {
        revision: state.revision,
        // Идентичность ответа — из серверной сессии (как архив и приглашения): клиент сверяет её с /session.
        actorId: session.actorId,
        role: session.role,
        objectId: row.obj,
        apartmentId: row.id,
        apartmentNumber: row.number,
        shipped: Boolean(row.shipped),
        open: open ? dto(state, open, row, session) : null,
        legacyServiceOpen: legacyServiceOpen(row, state.services || []),
        history: history.map((item) => dto(state, item, row, session)),
        actions: {
          returnToService: blocker
            ? {
                allowed: false,
                blocker: {
                  reason: blocker,
                  message: createBlockerTexts[blocker as keyof typeof createBlockerTexts],
                },
              }
            : { allowed: true, blocker: null },
        },
      };
    },

    async completeServiceWork(session: ServiceSession, input: ServiceInput = {}) {
      actor(session);
      const state = clone(read());
      const { found, row } = request(state, session, input);
      const blocker = completionBlocker(found, row, session, assemblyBlocker, state);
      if (blocker) {
        throw fail(
          ApiError,
          'CONFLICT',
          completionBlockerTexts[blocker as keyof typeof completionBlockerTexts],
          { reason: blocker },
        );
      }
      const invalid = validateText(input.completion, serviceTexts.noCompletion);
      if (invalid)
        throw fail(ApiError, 'VALIDATION', invalid, { details: { field: 'completion' } });
      if (found.workId && row.changeWork?.id === found.workId) {
        row.changeWork!.status = 'Завершена';
        row.changeWork!.finishedAt = now();
        delete row.targetTpl;
        delete row.templateDecision;
      }
      const completion = (input.completion as string).trim();
      found.completion = completion;
      found.completedAt = now();
      found.completedBy = session.actorId;
      found.status = serviceStatuses.done;
      found.completedSnapshot = captureReadyRecord({
        row,
        at: found.completedAt,
        workerName: session.displayName || session.actorId,
        document: row.readySnapshot?.document,
        seal: row.readySnapshot?.seal,
      });
      row.sealed = true;
      row.started = false;
      row.paused = false;
      delete row.pending;
      syncServiceMirror(state, row.id);
      audit(state, session, `Завершён сервис ${found.id} по квартире ${row.number}: ${completion}`);
      commit(state);
      return result(state, found, row, session, serviceTexts.completed);
    },
  };
}

// Демо-адаптер для createDemoApi: в демо-режиме роль выбирается в интерфейсе, поэтому
// role/actorId берутся из вызова; область объектов – из серверного состояния эмулятора.
// В релизном сервере используется createServiceRequestService с доверенной сессией.
/** Демо-вызов: роль и актор приходят в теле вместе с полями команды. */
export type DemoServiceInput = ServiceInput & { role?: Role; actorId?: string };
type ServiceApi = ReturnType<typeof createServiceRequestService>;
export type ServiceRequestMethods = {
  [K in keyof ServiceApi]: (input?: DemoServiceInput) => ReturnType<ServiceApi[K]>;
};

export function createServiceRequestMethods(
  options: ServiceDeps & { objectIds?: string[] | ((state: CabinetState) => string[]) },
): ServiceRequestMethods {
  const service = createServiceRequestService(options);
  const scope = () => {
    if (Array.isArray(options.objectIds)) return options.objectIds;
    const state = options.read();
    if (typeof options.objectIds === 'function') return options.objectIds(state);
    return [...new Set(state.rows.map((row) => row.obj).filter(Boolean))];
  };
  return Object.fromEntries(
    Object.entries(service).map(([name, method]) => [
      name,
      ({ role, actorId, ...input }: DemoServiceInput = {}) => {
        const people = [...(options.read().people || []), ...(options.people || [])];
        const displayName = people.find((item) => item.id === actorId)?.name;
        // actor() проверяет role/actorId сессии и отклоняет пустые (AUTH_REQUIRED).
        const session = { role, actorId, displayName, objectIds: scope() } as ServiceSession;
        return method(session, input);
      },
    ]),
  ) as ServiceRequestMethods;
}
