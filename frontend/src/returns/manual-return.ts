import type { ApiErrorClass, CabinetState, Person, ReturnToWork, Row } from '../types/domain.ts';
import { safePointReason } from '../api/pairing-pause.ts';
import { shipmentBlockerCode } from '../shipments_service/shipment-rules.ts';
import { side } from '../users_object/rules.ts';
import { objectTechnicians } from '../api/object-technicians.ts';
import { activeApartment } from '../api/work-session.ts';
import { pendingVersionDecision } from '../template-versions.ts';
import { cancelWork } from '../change_work/engine.ts';
import { beginPhysicalRework, pauseReasons, reportReady, workTypes } from './episode.ts';
import { hasWorkReason, sessionBlockers } from '../api/session-blockers.ts';
import type { SessionBlocker } from '../api/session-blockers.ts';
import { roles as roleLabels } from '../domain.ts';

const active = (r: ReturnToWork | null | undefined): r is ReturnToWork =>
  r?.kind === 'manual' && r.status === 'Активен';
const manager = (p: Person) =>
  side(p) === 'integrator' && p.roles.some((r) => ['admin', 'rp', 'engineer'].includes(r));
const cancelAllowed = (state: CabinetState, r: ReturnToWork, p: Person) =>
  r.by === p.id || (manager(p) && state.people?.some((u) => u.id === r.by && !u.active));
export type PackingProven = (state: CabinetState, row: Row) => boolean;

/** Кто назначил доработку: имя из записи, справочник сотрудников или роль (не пусто). */
export function reworkAuthor(state: CabinetState, r: ReturnToWork) {
  return (
    r.byName?.trim() ||
    state.people?.find((p) => p.id === r.by)?.name ||
    (r.byRole && roleLabels[r.byRole as keyof typeof roleLabels]) ||
    'Сотрудник интегратора'
  );
}

/**
 * Почему назначенный наладчик сейчас не может начать или продолжить доработку
 * (структурная блокировка карточки; одна и та же для любого зрителя).
 */
export function reworkBlocker(
  state: CabinetState,
  row: Row,
  r: ReturnToWork,
): SessionBlocker | null {
  if (!hasWorkReason(r.basis)) return sessionBlockers.reasonRequired();
  const begin = !r.startedAt;
  if (!begin && !row.paused) return null;
  if (row.needsReassignment) return sessionBlockers.reassignment();
  if (!row.worker) return sessionBlockers.notAssignee('Наладчик не назначен');
  const pending = begin ? pendingVersionDecision(row, state.templates) : null;
  if (pending) return sessionBlockers.pendingDecision(pending.version);
  const other = activeApartment(state, row.worker, row.id);
  if (other) return sessionBlockers.otherApartment(other.id, String(other.number));
  const safe = safePointReason(state, row);
  if (safe) return sessionBlockers.safePoint(safe);
  if (
    begin &&
    row.changeWork?.id &&
    row.changeWork.id === r.workId &&
    row.changeWork.status === 'Назначена'
  )
    return { ...sessionBlockers.changeContext(), message: 'Начните работу по изменению шаблона' };
  return null;
}

export function returnEligible(
  state: CabinetState,
  row: Row,
  person: Person,
  proven: PackingProven,
) {
  if (
    !person.active ||
    !manager(person) ||
    !row.readySnapshot ||
    row.readySnapshot.objectId !== row.obj ||
    row.readySnapshot.rowId !== row.id ||
    safePointReason(state, row) ||
    Object.keys(row.workflow?.failures || {}).length ||
    Object.keys(row.finalChecks?.results?.failures || {}).length ||
    shipmentBlockerCode(row, {
      objectId: row.obj,
      templates: state.templates,
      services: state.services,
    })
  )
    return false;
  return proven(state, row) === true;
}

// Only bind to the real wizard's finalisation predicate. A pre-wizard parent must fail closed.
/** Тело запросов /manual-return (поля читаются по действию). */
export interface ManualReturnInput {
  objectId?: string;
  rowId?: string;
  expectedRevision?: number;
  basis?: unknown;
  workerId?: string;
  action?: string;
  reason?: string;
  workList?: unknown;
  workTypes?: unknown;
}

export interface ManualReturnDeps {
  resolve: (input: ManualReturnInput) => {
    state: CabinetState;
    person: Person;
    objectId: string;
  };
  save: (state: CabinetState) => void;
  ApiError: ApiErrorClass;
  proven?: PackingProven;
  now?: () => string;
}

export function createManualReturns({
  resolve,
  save,
  ApiError,
  proven = () => false,
  now = () => new Date().toISOString(),
}: ManualReturnDeps) {
  function context(input: ManualReturnInput) {
    const { state, person, objectId } = resolve(input);
    if (!person.active || side(person) !== 'integrator')
      throw new ApiError('FORBIDDEN', 'Нет доступа');
    const row = state.rows.find((r) => r.obj === objectId && r.id === input.rowId);
    if (!row || row.shipped || row.resident) throw new ApiError('NOT_FOUND', 'Комплект недоступен');
    return { state, person, row, objectId };
  }
  return {
    async getManualReturn(input: ManualReturnInput = {}) {
      const { state, person, row, objectId } = context(input);
      const r = row.returnToWork;
      return {
        objectId,
        rowId: row.id,
        revision: state.revision,
        canReturn: returnEligible(state, row, person, proven),
        active: active(r)
          ? {
              id: r.id,
              basis: r.basis?.trim() || '',
              author: reworkAuthor(state, r),
              at: r.at,
              state: !r.startedAt ? 'Назначена' : row.paused ? 'Пауза' : 'В работе',
              canCancel: !r.startedAt && cancelAllowed(state, r, person),
              canPerform:
                person.id === row.worker && person.roles.includes('tech') && !row.needsReassignment,
              canPause:
                !!r.startedAt &&
                !row.paused &&
                (person.id === row.worker ||
                  person.roles.some((role) => ['rp', 'engineer'].includes(role))),
              workList: r.workList || '',
              workTypes: r.workTypes || [],
              pauseReason: r.startedAt && row.paused ? r.pauses?.at(-1)?.reason || '' : '',
              blocker: reworkBlocker(state, row, r),
            }
          : null,
      };
    },
    async startManualReturn(input: ManualReturnInput = {}) {
      const { state, person, row } = context(input);
      if (!manager(person))
        throw new ApiError(
          'FORBIDDEN',
          'Вернуть комплект может администратор, РП интегратора или инженер',
        );
      if (input.expectedRevision !== state.revision || !Number.isSafeInteger(state.revision + 1))
        throw new ApiError('CONFLICT', 'Состояние изменилось. Обновите карточку.');
      if (!returnEligible(state, row, person, proven))
        throw new ApiError(
          'BLOCKED',
          'Вернуть можно только полностью готовый комплект с подтверждениями всех этапов',
        );
      const basis = typeof input.basis === 'string' ? input.basis.trim() : '';
      if (!basis) throw new ApiError('VALIDATION', 'Укажите основание возврата в работу');
      const worker = input.workerId as string;
      if (!objectTechnicians(state, row.obj).some((p) => p.id === worker))
        throw new ApiError('VALIDATION', 'Укажите активного исполнителя объекта');
      const at = now();
      const r: ReturnToWork = {
        id: 'RET-' + ++state.revision,
        kind: 'manual',
        byRole: person.roles[0],
        initialWorker: worker,
        status: 'Активен',
        basis,
        worker,
        previousConfig: {
          tpl: row.tpl,
          version: row.version,
          snapshot: structuredClone(row.snapshot),
        },
        by: person.id,
        byName: person.name,
        at,
        newBox: false,
        // returnEligible требует readySnapshot.
        previousReadyAt: row.readySnapshot!.at,
      };
      row.returnToWork = r;
      if (row.worker !== worker)
        row.assignmentHistory = [
          ...(row.assignmentHistory || []),
          {
            action: 'replace',
            previousWorkerId: row.worker,
            workerId: worker,
            actorId: person.id,
            revision: state.revision,
            at,
          },
        ];
      Object.assign(row, { worker, started: true, paused: true });
      row.finishJournal = [
        ...(row.finishJournal || []),
        {
          key: 'return-start',
          text: 'Назначена доработка комплекта',
          by: person.id,
          at,
          revision: state.revision,
        },
      ];
      save(state);
      return { rowId: row.id, revision: state.revision };
    },
    async updateManualReturn(input: ManualReturnInput = {}) {
      const { state, person, row } = context(input);
      if (input.expectedRevision !== state.revision || !Number.isSafeInteger(state.revision + 1))
        throw new ApiError('CONFLICT', 'Состояние изменилось. Обновите карточку.');
      const r = row.returnToWork;
      if (!active(r)) throw new ApiError('BLOCKED', 'Нет открытой доработки');
      const own =
        person.id === row.worker && person.roles.includes('tech') && !row.needsReassignment;
      const at = now();
      if (input.action === 'cancel') {
        if (r.startedAt || (row.changeWork?.physicalStarted && row.changeWork.id === r.workId))
          throw new ApiError('BLOCKED', 'Работы уже начаты');
        if (!cancelAllowed(state, r, person))
          throw new ApiError('FORBIDDEN', 'Отменить может инициатор доработки');
        if (r.workId && row.changeWork?.id === r.workId) cancelWork(state, row, { at });
        for (const d of row.versionDecisions || []) if (d.episodeId === r.id) d.canceled = true;
        if (r.previousConfig) Object.assign(row, r.previousConfig);
        if (!row.packing?.done || !row.sealed)
          throw new ApiError('BLOCKED', 'Нет действующей пломбы');
        Object.assign(row, { started: false, paused: false });
        delete row.rework;
        Object.assign(r, { status: 'Отменена', finishedAt: at, finishedBy: person.id });
        row.returnHistory = [...(row.returnHistory || []), structuredClone(r)];
      } else if (input.action === 'begin' || input.action === 'resume') {
        if (!own) throw new ApiError('FORBIDDEN', 'Доступно назначенному наладчику');
        if (input.action === 'begin' ? r.startedAt : !r.startedAt || !row.paused)
          throw new ApiError('BLOCKED', 'Действие недоступно');
        // Та же структурная блокировка, что видна в плашке карточки (reworkBlocker).
        const blocker = reworkBlocker(state, row, r);
        if (blocker) throw new ApiError('BLOCKED', blocker.message);
        beginPhysicalRework(row, { actorId: person.id, at, revision: state.revision + 1 });
        row.paused = false;
        if (r.pauses?.at(-1) && !r.pauses.at(-1)!.until) r.pauses.at(-1)!.until = at;
      } else if (input.action === 'pause') {
        if (!own && !person.roles.some((role) => ['rp', 'engineer'].includes(role)))
          throw new ApiError('FORBIDDEN', 'Нет права приостановить доработку');
        if (!r.startedAt || row.paused || safePointReason(state, row))
          throw new ApiError('BLOCKED', 'Нет безопасной точки для паузы');
        if (!pauseReasons.includes(input.reason as string))
          throw new ApiError('VALIDATION', 'Выберите причину паузы');
        row.paused = true;
        r.pauses = [...(r.pauses || []), { at, by: person.id, reason: input.reason as string }];
      } else if (input.action === 'report') {
        if (!own) throw new ApiError('FORBIDDEN', 'Доступно назначенному наладчику');
        if (!r.startedAt || row.paused) throw new ApiError('BLOCKED', 'Доработка не в работе');
        if (!hasWorkReason(r.basis))
          throw new ApiError('BLOCKED', sessionBlockers.reasonRequired().message);
        const list = typeof input.workList === 'string' && input.workList.trim();
        if (
          !list ||
          list.length > 4000 ||
          !Array.isArray(input.workTypes) ||
          !input.workTypes.length ||
          input.workTypes.some((t: unknown) => !workTypes.includes(t as string))
        )
          throw new ApiError('VALIDATION', 'Заполните список выполненных работ и вид работ');
        r.workList = list;
        r.workTypes = [
          ...new Set([...(r.byTemplate ? ['По шаблону'] : []), ...(input.workTypes as string[])]),
        ];
      } else throw new ApiError('VALIDATION', 'Неизвестное действие');
      state.revision++;
      save(state);
      return { rowId: row.id, revision: state.revision };
    },
  };
}

// Call only inside successful packing → sealed transaction, never as a public command.
export function finalizeManualReturn(row: Row, actorId: string, at: string, revision: number) {
  const r = row.returnToWork;
  if (!active(r)) return false;
  if (!hasWorkReason(r.basis)) throw new Error(sessionBlockers.reasonRequired().message);
  if (!r.startedAt || !reportReady(r))
    throw new Error('Заполните список выполненных работ и вид работ');
  if (!row.sealed || !r.newBox || !row.packing?.done || row.worker !== actorId)
    throw new Error('Возврат нельзя закрыть без новой упаковки назначенным наладчиком');
  row.returnToWork = { ...r, status: 'Завершён', finishedAt: at, finishedBy: actorId };
  row.returnHistory = [...(row.returnHistory || []), structuredClone(row.returnToWork)];
  row.finishJournal = [
    ...(row.finishJournal || []),
    {
      key: 'return-finish',
      text: 'Доработка завершена, комплект упакован повторно',
      by: actorId,
      at,
      revision,
    },
  ];
  return true;
}
