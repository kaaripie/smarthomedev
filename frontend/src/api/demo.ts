import type {
  CabinetState,
  KeyValueStorage,
  Role,
  Row,
  SaveOptions,
  ServiceRequest,
  Template,
  WorkCase,
} from '../types/domain.ts';
import { safePointReason } from './pairing-pause.ts';
import { longPauseDeadline } from './production-calendar.ts';
import { archivedFamily } from '../templates/archive-state.ts';
import { roles, workers, can, stages, delivery } from '../domain.ts';
import {
  assembledWorker,
  OWNER_REQUIRED,
  OWNER_LOCKED,
  ownerRequiredText,
  ownerLockedText,
  recordOwner,
} from './assembly-owner.ts';
import { activeChange, configuration, projectTemplateState } from '../template-versions.ts';
import { migrateRegistryState } from './registry-state.ts';
import { storeKitState, statusAfterCommand } from './kit-lifecycle.ts';
import { freshCabinetState } from '../demo/initial-state.ts';
import { createVersionDecisionMethods } from './version-decisions.ts';
import { createSelfAssignmentMethods } from './self-assignment.ts';
import { objectTechnicians } from './object-technicians.ts';
import { createAssemblyStartMethods } from './assembly-start.ts';
import { createHeadMarkingMethods } from './head-marking.ts';
import { ensureUsersObjectState } from '../users_object/methods.ts';
import { publicPairingSearches } from './device-pairing.ts';
import { publicSettingsDebts } from './device-checks.ts';
import {
  openRequestFor,
  serviceStatusLabel,
  serviceWorkerAssignmentReason,
} from '../shipments_service/service-rules.ts';
import { engineerCapable, workerAssignCapable } from '../users_object/rules.ts';
import { createChangeWorkMethods } from '../change_work/methods.ts';

const KEY = 'smarthome-sdds-registry-v1';
const clone = <T>(value: T): T => structuredClone(value);
export class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function templateOptions(state: CabinetState) {
  const latest = new Map<string, Template>();
  for (const t of state.templates) {
    const key = `${t.obj}:${t.family}`;
    if (t.published && (!latest.has(key) || latest.get(key)!.version < t.version))
      latest.set(key, t);
  }
  return [...latest.values()].map((t): Template & { archived?: boolean } =>
    archivedFamily(state, t) ? { ...t, archived: true } : t,
  );
}

/**
 * Состояние доработки собранного комплекта для бейджей реестра и карточки. Сервис (отгруженная
 * квартира) сюда не входит: у него свои бейджи «<статус> + Сервис».
 */
export function reworkState(row: Row): Row['reworkState'] {
  if (row.shipped || row.resident) return undefined;
  const r = row.returnToWork;
  if (r?.status === 'Активен') return !r.startedAt ? 'assigned' : row.paused ? 'paused' : 'active';
  if (!row.rework && row.workCase?.kind !== 'rework') return undefined;
  const started = row.workCase?.status === 'В работе' || row.changeWork?.physicalStarted === true;
  return !started ? 'assigned' : row.paused ? 'paused' : 'active';
}

function kitKey(row: Row, catalog: Template[]) {
  if (row.kitStatus === 'K4d') return 'longPause';
  if (!configuration(row, catalog)) return 'design';
  if (
    row.resident ||
    row.shipped ||
    row.sealed ||
    row.rework ||
    row.returnToWork?.status === 'Активен'
  )
    return 'packed';
  if (row.paused) return 'pause';
  return row.started ? 'assembly' : 'ready';
}

function assignmentReason(row: Row, kind: string, state: CabinetState) {
  const { templates: catalog, services = [] } = state;
  if (row.resident) return 'Комплект у жителя';
  if (['worker', 'release-worker'].includes(kind) && safePointReason(state, row))
    return safePointReason(state, row);
  if (kind === 'release-worker' || kind === 'clear-template') {
    const status = statusAfterCommand(row, services);
    if (!['K1', 'K2'].includes(status))
      return kind === 'clear-template'
        ? 'Сборка уже началась: снять шаблон нельзя'
        : 'После начала работы наладчика можно только сменить';
    return (kind === 'release-worker' ? row.worker : row.tpl) ? '' : 'Назначение отсутствует';
  }
  if (kind === 'worker') {
    if (statusAfterCommand(row, services) === 'K5') return '';
    const service = serviceWorkerAssignmentReason(row, services);
    if (service !== null) return service;
    // Сохранённый флаг сервиса без записи заявки или работа по изменению (эталон reason()).
    if (activeChange(row) && ['K6', 'K8'].includes(statusAfterCommand(row, services))) return '';
    if (row.service || activeChange(row)) return 'Открыт сервис или работа по изменению';
  }
  if (row.service || activeChange(row)) return 'Назначение в сервисе/изменении пока не перенесено';
  if (kind === 'template') {
    if (row.shipped) return 'Отгружен: только через сервис';
    if (row.started || row.sealed) return 'Работа начата или комплект упакован: нужна доработка';
    if (projectTemplateState(row, catalog).blocksFinalization) return 'Сначала решение по версии';
    return '';
  }
  if (row.shipped) return 'Назначение через сервисное обращение';
  if (row.sealed) return 'Комплект уже собран';
  if (row.started && !row.paused) return 'Сначала безопасная пауза';
  return '';
}

// serviceRowLabel прототипа для вкладки «Сервис и доработки».
function serviceRowLabel(row: Row, services: ServiceRequest[] = []) {
  const open = openRequestFor(row, services);
  if (open) return `${open.id} · ${serviceStatusLabel(open.status, row.paused)}`;
  if (row.service) return 'Сервис';
  if (row.rework || row.workCase?.kind === 'rework' || row.returnToWork?.status === 'Активен') {
    const work = row.workCase,
      stage = work?.status
        ? row.paused
          ? 'Приостановлена'
          : row.started
            ? 'В работе'
            : 'Ожидает начала'
        : '';
    return [work?.workId, 'Доработка', stage].filter(Boolean).join(' · ');
  }
  return '';
}

export function createDemoStore(storage: KeyValueStorage) {
  function read(): CabinetState {
    let raw;
    try {
      raw = storage.getItem(KEY);
    } catch {
      throw new ApiError('STORAGE', 'Хранилище браузера недоступно');
    }
    if (!raw) return ensureUsersObjectState(freshCabinetState());
    let state;
    try {
      state = ensureUsersObjectState(migrateRegistryState(JSON.parse(raw)));
    } catch {
      throw new ApiError('CORRUPT', 'Повреждены демоданные. Сбросьте их с подтверждением.');
    }
    const due = state.rows.filter(
      (row) => row.kitStatus === 'K4' && statusAfterCommand(row, state.services) === 'K4d',
    );
    if (due.length) {
      state.revision++;
      save(state);
      for (const row of due) row.kitStatus = 'K4d';
    }
    return state;
  }
  function save(state: CabinetState, options?: SaveOptions) {
    try {
      storeKitState(storage, KEY, state, options);
    } catch (caught) {
      const error = caught as Error & { reason?: string; code?: string };
      if (error.reason === 'KIT_OWNER_REQUIRED')
        throw new ApiError(OWNER_REQUIRED, ownerRequiredText);
      if (error.code === 'INVALID_KIT_STATUS') throw new ApiError('BLOCKED', error.message);
      throw new ApiError('STORAGE', 'Изменения не сохранены: хранилище недоступно');
    }
  }
  return { read, save, ApiError };
}

/** Запрос предпросмотра/назначения демо-API (тело POST /assignments*). */
export interface AssignmentRequest {
  role: Role;
  actorId?: string;
  roles?: Role[];
  kind: string;
  ids: unknown;
  targetId?: string | null;
  expectedRevision?: number;
  objectId?: string;
}

export function createDemoApi(storage: KeyValueStorage) {
  const { read, save } = createDemoStore(storage);
  // role — роль операции из сессии; accountRoles — все роли учётной записи от доверенного слоя
  // (v8.12 allow('engineer') / mayAssignWorker по любой роли, смешанная со стороной застройщика —
  // отказ). Без accountRoles (прямой вызов) — прежнее правило can(role, kind).
  function authorize(role: Role, kind: string, accountRoles: Role[] | undefined) {
    const allowed = ['template', 'clear-template'].includes(kind)
      ? engineerCapable({ role, roles: accountRoles })
      : ['worker', 'release-worker'].includes(kind) &&
        workerAssignCapable({ role, roles: accountRoles });
    if (!roles[role] || !allowed || (!accountRoles && !can(role, kind)))
      throw new ApiError('FORBIDDEN', 'Нет права на операцию');
  }
  function preview(state: CabinetState, ids: unknown, kind: string) {
    if (!Array.isArray(ids) || !ids.length || ids.some((id) => typeof id !== 'string'))
      throw new ApiError('VALIDATION', 'Выберите квартиры');
    return [...new Set(ids as string[])].map((id) => {
      const row = state.rows.find((item) => item.id === id);
      const message = row ? assignmentReason(row, kind, state) : 'Квартира не найдена';
      return { id, number: row?.number || id, eligible: !message, reason: message };
    });
  }
  return {
    ...createVersionDecisionMethods({ read, save, ApiError }),
    ...createSelfAssignmentMethods({ read, save, ApiError }),
    ...createAssemblyStartMethods({ read, save, ApiError }),
    ...createHeadMarkingMethods({ read, save, ApiError }),
    ...createChangeWorkMethods({ read, save, ApiError }),
    async getRegistry() {
      const state = read();
      const rows = state.rows.map((stored) => {
        const { returnToWork, ...row } = stored;
        delete row.pending;
        delete row.returnHistory;
        const kit = kitKey(stored, state.templates);
        const config = configuration(row, state.templates),
          request = openRequestFor(row, state.services);
        return {
          ...row,
          templateLabel: configuration(row, state.templates)?.name || 'Не назначен',
          ...(config?.family ? { templateFamily: config.family } : {}),
          ...(config?.rev ? { templateLayoutRevision: config.rev } : {}),
          templateState: projectTemplateState(stored, state.templates),
          manualReturnActive: returnToWork?.kind === 'manual' && returnToWork.status === 'Активен',
          ...(returnToWork?.status === 'Активен'
            ? { returnToWork: { status: 'Активен', newBox: returnToWork.newBox === true } }
            : {}),
          kitKey: kit,
          ...(stored.kitStatus === 'K4' ? { longPauseAt: longPauseDeadline(stored) } : {}),
          kitStatus: stored.kitStatus || statusAfterCommand(stored, state.services),
          kitLabel: stages[kit],
          ...(reworkState(stored) ? { reworkState: reworkState(stored) } : {}),
          deliveryLabel: delivery(row),
          workerLabel:
            kit === 'packed'
              ? assembledWorker(stored, state.people || workers)
              : workers.find((worker) => worker.id === row.worker)?.name || 'Не назначен',
          serviceLabel: serviceRowLabel(row, state.services),
          ...(request
            ? {
                serviceWorkerId: request.worker || null,
                serviceWorkerLabel:
                  state.people?.find((p) => p.id === request.worker)?.name || 'Не назначен',
              }
            : {}),
        };
      });
      const capabilities = Object.fromEntries(
        Object.keys(roles).map((role) => [
          role,
          {
            template: can(role as Role, 'template'),
            worker: can(role as Role, 'worker'),
            // UC-02 (v8.12 allow('engineer')): добавление и импорт квартир.
            apartments: role === 'engineer',
          },
        ]),
      );
      return clone({
        revision: state.revision,
        objectId: 'o1',
        objectLabel: 'Объект 1 · Демонстрационный объект',
        rows,
        templates: templateOptions(state),
        workers,
        roles,
        stages,
        capabilities,
        pairingSearches: publicPairingSearches(state),
        settingsDebts: publicSettingsDebts(state),
      });
    },
    async previewAssignment({ role, roles: accountRoles, kind, ids }: AssignmentRequest) {
      authorize(role, kind, accountRoles);
      const state = read();
      return { revision: state.revision, role, kind, items: preview(state, ids, kind) };
    },
    async assign({
      role,
      actorId,
      roles: accountRoles,
      kind,
      ids,
      targetId,
      expectedRevision,
      objectId = 'o1',
    }: AssignmentRequest) {
      authorize(role, kind, accountRoles);
      const state = read();
      if (expectedRevision !== state.revision)
        throw new ApiError(
          'CONFLICT',
          'Данные изменились. Обновите список и повторите предпросмотр.',
        );
      const list =
        kind === 'template'
          ? templateOptions(state).filter((t) => t.obj === objectId && !t.archived)
          : objectTechnicians(state, objectId);
      if (kind === 'worker' && !targetId) throw new ApiError(OWNER_REQUIRED, ownerRequiredText);
      const clearing = ['release-worker', 'clear-template'].includes(kind);
      if (clearing && targetId)
        throw new ApiError('VALIDATION', 'Для снятия назначение не указывается');
      const target = (list as Array<{ id: string; version?: number }>).find(
        (item) => item.id === targetId,
      );
      if (!clearing && !target) throw new ApiError('VALIDATION', 'Выберите допустимое значение');
      const items = preview(state, ids, kind);
      for (const item of items) {
        const row = state.rows.find((r) => r.id === item.id);
        // eligible только для найденной строки; target задан для kind !== снятие.
        if (
          item.eligible &&
          kind === 'worker' &&
          row!.needsReassignment &&
          row!.worker === target!.id
        )
          Object.assign(item, {
            eligible: false,
            reason: 'Для переназначения выберите другого наладчика',
          });
      }
      const changedIds = items.filter((item) => item.eligible).map((item) => item.id);
      if (
        kind === 'worker' &&
        !changedIds.length &&
        items.some((item) =>
          state.rows.some(
            (row) => row.id === item.id && (row.sealed || row.shipped || row.resident),
          ),
        )
      )
        throw new ApiError(OWNER_LOCKED, ownerLockedText);
      if (changedIds.length) {
        if (!Number.isSafeInteger(state.revision + 1)) {
          throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
        }
        state.rows = state.rows.map((row): Row => {
          if (!changedIds.includes(row.id)) return row;
          if (kind === 'clear-template')
            return { ...row, tpl: null, version: null, snapshot: null };
          if (kind === 'release-worker') {
            const next = { ...row, worker: null };
            recordOwner(
              next,
              {
                action: 'release',
                actorId,
                workerId: null,
                previousWorkerId: row.worker,
                revision: state.revision + 1,
                at: new Date().toISOString(),
              },
              ApiError,
            );
            return next;
          }
          if (kind === 'worker') {
            const next: Row = { ...row, worker: target!.id };
            if (row.worker !== target!.id) {
              const ep =
                openRequestFor(row, state.services) ||
                (row.returnToWork?.status === 'Активен' && row.returnToWork);
              if (ep) {
                if (!Object.hasOwn(ep, 'initialWorker'))
                  ep.initialWorker = ep.worker || row.worker || null;
                ep.workerChanges = [
                  ...(ep.workerChanges || []),
                  { from: row.worker, to: target!.id, by: actorId, at: new Date().toISOString() },
                ];
              }
            }
            delete next.needsReassignment;
            if (!openRequestFor(row, state.services) || row.needsReassignment)
              recordOwner(
                next,
                {
                  action: row.worker ? 'reassign' : 'assign',
                  actorId,
                  workerId: target!.id,
                  previousWorkerId: row.worker || null,
                  revision: state.revision + 1,
                  at: new Date().toISOString(),
                },
                ApiError,
              );
            if (['service', 'rework'].includes(next.workCase?.kind as string)) {
              next.workCase = { ...(next.workCase as WorkCase), workerId: target!.id };
            }
            return next;
          }
          return {
            ...row,
            tpl: target!.id,
            version: target!.version,
            snapshot: clone(target as Template),
            started: false,
            paused: false,
          };
        });
        if (kind === 'worker') {
          // Штатное переназначение: исполнитель открытой обычной заявки следует за строкой и
          // workCase (completionBlocker отказывает при расхождении). Связанные UC-12 — у владельца.
          state.services = (state.services || []).map((item) => {
            const row = state.rows.find((r) => r.id === item.apt);
            return row &&
              changedIds.includes(row.id) &&
              openRequestFor(row, state.services) === item &&
              !item.workId
              ? { ...item, worker: target!.id }
              : item;
          });
        }
        state.revision++;
        save(state);
      }
      return {
        revision: state.revision,
        changedIds,
        skipped: items.filter((item) => !item.eligible),
      };
    },
    async resetDemo() {
      let revision = 0;
      try {
        revision = read().revision;
      } catch (error) {
        if ((error as { code?: string }).code !== 'CORRUPT') throw error;
      }
      if (!Number.isSafeInteger(revision + 1)) {
        throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
      }
      save({ ...freshCabinetState(), revision: revision + 1 }, { replace: true });
    },
  };
}
