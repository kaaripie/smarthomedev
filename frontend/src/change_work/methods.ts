/**
 * UC-12 · Команды исполнения changeWork над состоянием ЛК (демо-хранилище или сервер).
 * Все проверки — здесь, на стороне ЛК; UI только отображает причины из rules.changeWorkView.
 * Переходы — change_work/engine.ts (общие с решениями по версии и хуком после пломбы).
 * Сервисная заявка отгруженного комплекта — shipments_service/service-linked.ts (через engine).
 */
import type { ApiErrorClass, CabinetState, Role, Row, Template } from '../types/domain.ts';
import { engineerCapable } from '../users_object/rules.ts';
import { configuration } from '../template-versions.ts';
import { migrateRegistryState } from '../api/registry-state.ts';
import { finishGate, finishFlowAdapterFrom } from '../assembly_finish/projection.ts';
import { finishFlowAdapter } from '../api/device-pairing.ts';
import {
  ChangeWorkError,
  assignConfig,
  cancelWork,
  continueVersionWork,
  createWork,
  diffOf,
  finishDisassembly,
  finishTechnical,
  returnDevice,
  startWork,
} from './engine.ts';
import {
  STATUS,
  TEXT,
  cancelReason,
  changeGuard,
  continueReason,
  diffRows,
  finishDisassemblyReason,
  finishTechnicalReason,
  hasBegun,
  replacementTargets,
  returnReason,
  startReason,
  taskReason,
} from './rules.ts';
import { pendingVersionDecision } from '../template-versions.ts';
import { reconcileUpdateTechnical } from './auto-technical.ts';

const clone = <T>(value: T): T => structuredClone(value);
const flow = finishFlowAdapterFrom(finishFlowAdapter);
const targetLabel = (t: Template) => t.name + ' · v' + t.version;

/** Тело команд changeWork: поля сессии (role, roles, actorId, displayName) добавляет сервер. */
export interface ChangeWorkRequest {
  role?: Role;
  roles?: Role[];
  actorId?: string;
  displayName?: string;
  expectedRevision?: number;
  rowId?: string;
  targetId?: string;
  reason?: unknown;
  code?: string;
  confirmed?: unknown;
  index?: unknown;
  done?: unknown;
  newBox?: unknown;
}

type ReasonOf = (state: CabinetState, row: Row, role: Role, actorId: string) => string;

export function createChangeWorkMethods({
  read,
  save,
  ApiError,
  now,
}: {
  read: () => CabinetState;
  save: (state: CabinetState) => void;
  ApiError: ApiErrorClass;
  now?: () => string;
}) {
  const at = () => (now ? now() : new Date().toISOString());

  function begin({ expectedRevision, rowId }: ChangeWorkRequest) {
    const state = read();
    if (expectedRevision !== state.revision) {
      throw new ApiError('CONFLICT', 'Данные изменились. Обновите карточку и повторите действие.');
    }
    if (!Number.isSafeInteger(state.revision + 1)) {
      throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
    }
    const row = state.rows.find((item) => item.id === rowId);
    if (!row) throw new ApiError('NOT_FOUND', 'Квартира не найдена');
    return { state, row };
  }

  function guarded<T>(mutate: () => T): T {
    try {
      return mutate();
    } catch (error) {
      if (error instanceof ChangeWorkError) throw new ApiError(error.code, error.message);
      throw error;
    }
  }

  function commit(state: CabinetState, rowId: string, extra: Record<string, unknown> = {}) {
    state.revision++;
    let next;
    try {
      next = migrateRegistryState(state);
    } catch {
      throw new ApiError('CORRUPT', 'Изменение не сохранено: нарушена целостность состояния');
    }
    save(next);
    return { revision: next.revision, rowId, ...extra };
  }

  const audit = (
    row: Row,
    actorId: string | undefined,
    action: string,
    details: Record<string, unknown> = {},
  ) => {
    row.changeWorkHistory = [
      ...(row.changeWorkHistory || []),
      { action, actorId, at: at(), workId: row.changeWork?.id || null, ...details },
    ];
  };

  function planReplacement(
    { role, roles, targetId, reason }: ChangeWorkRequest,
    state: CabinetState,
    row: Row,
    { requireReason = true } = {},
  ) {
    const guard = changeGuard(state, row, role, roles);
    if (guard)
      throw new ApiError(engineerCapable({ role, roles }) ? 'BLOCKED' : 'FORBIDDEN', guard);
    const targets = replacementTargets(state, row);
    if (!targets.length) throw new ApiError('BLOCKED', TEXT.noTarget);
    // proto changeConfigDialog: недоступная цель → версия по умолчанию (наибольшая).
    const target = targets.find((t) => t.id === targetId) || (requireReason ? null : targets[0]);
    const why = typeof reason === 'string' ? reason.trim() : '';
    if (!target || (requireReason && !why)) throw new ApiError('VALIDATION', TEXT.needTargetReason);
    if (why.length > 4000) throw new ApiError('VALIDATION', 'Обоснование длиннее 4000 символов');
    const begun = hasBegun(row);
    if (begun && !activeChange(row) && (row.workCase || row.rework)) {
      throw new ApiError('UNSUPPORTED', 'Нельзя подменить существующий сервис или доработку');
    }
    return { target, targets, why, begun };
  }

  const activeChange = (row: Row) =>
    Boolean(row.changeWork) && !['Завершена', 'Отменена'].includes(row.changeWork!.status);

  function techCommand(request: ChangeWorkRequest, reasonOf: ReasonOf) {
    const { role, actorId } = request;
    const { state, row } = begin(request);
    // Правила отказывают без роли наладчика и назначенного исполнителя.
    const reason = reasonOf(state, row, role as Role, actorId as string);
    if (reason) throw new ApiError(role === 'tech' ? 'BLOCKED' : 'FORBIDDEN', reason);
    // Пустая причина означает применённую работу назначенного наладчика.
    return {
      state,
      row: row as Row & { changeWork: NonNullable<Row['changeWork']> },
      actorId: actorId as string,
    };
  }

  return {
    /**
     * proto changeConfigDialog(kind='replace') → changePreview: список целей (все опубликованные
     * шаблоны объекта, кроме текущего) и отчёт configDiff по выбранной; состояние не меняется.
     */
    async previewTemplateReplacement(request: ChangeWorkRequest = {}) {
      const { state, row } = begin(request);
      const plan = planReplacement(request, state, row, { requireReason: false });
      const source = configuration(row, state.templates);
      return clone({
        revision: state.revision,
        rowId: row.id,
        source,
        targets: plan.targets.map((t) => ({ id: t.id, label: targetLabel(t), version: t.version })),
        target: { id: plan.target.id, label: targetLabel(plan.target) },
        diff: diffRows(diffOf(source, plan.target)),
        begun: plan.begun,
        note: plan.begun ? TEXT.begunNote : TEXT.unbegunNote,
        submit: plan.begun ? TEXT.submitBegun : TEXT.submitUnbegun,
        changesConfiguration: !plan.begun,
      });
    },

    /** proto commitChange(kind='replace'). */
    async assignTemplateReplacement(request: ChangeWorkRequest = {}) {
      const { actorId, displayName } = request;
      const { state, row } = begin(request);
      const { target, why, begun } = planReplacement(request, state, row);
      if (!begun) {
        // Неначатая квартира: конфигурация назначается сразу, работа не создаётся.
        assignConfig(row, target, false);
        audit(row, actorId, 'assign-config', {
          targetId: target.id,
          version: target.version,
          reason: why,
        });
        return commit(state, row.id, { workId: null, applied: true });
      }
      const source = configuration(row, state.templates);
      const work = guarded(() =>
        createWork(state, row, {
          kind: 'replace',
          target,
          diff: diffOf(source, target),
          reason: why,
          // actorId сессии подставляет сервер.
          actorId: actorId as string,
          actorName: displayName,
          at: at(),
        }),
      );
      audit(row, actorId, 'assign-replace', {
        targetId: target.id,
        version: target.version,
        reason: why,
      });
      return commit(state, row.id, { workId: work.id, workCaseId: row.workCase?.id || null });
    },

    /** proto startChangeWork. Повтор после начала — BLOCKED, состояние не меняется. */
    async startChangeWork(request: ChangeWorkRequest = {}) {
      const { state, row, actorId } = techCommand(request, startReason);
      guarded(() => startWork(state, row, { actorId, at: at() }));
      audit(row, actorId, 'start', { note: 'отмена без восстановления более недоступна' });
      return commit(state, row.id, { status: row.changeWork.status });
    },

    /** proto confirmChangeReturn: ДЕМО-подтверждение возврата экземпляра в B2C. */
    async confirmChangeReturn(request: ChangeWorkRequest = {}) {
      const { code } = request;
      const { state, row, actorId } = techCommand(request, (s, r, role, actor) =>
        returnReason(s, r, role, actor, code as string),
      );
      if (request.confirmed !== true) {
        throw new ApiError('VALIDATION', 'Подтвердите возврат экземпляра и снятие маркировки');
      }
      guarded(() => returnDevice(state, row, code as string, { actorId, at: at() }));
      audit(row, actorId, 'return-b2c', { code, demo: true });
      return commit(state, row.id, { code, status: row.changeWork.status });
    },

    /** proto finishDisassembly: новая конфигурация, все прежние проверки сброшены, шаг 1. */
    async finishDisassembly(request: ChangeWorkRequest = {}) {
      const { state, row, actorId } = techCommand(request, finishDisassemblyReason);
      finishDisassembly(state, row, { actorId, at: at() });
      audit(row, actorId, 'finish-disassembly', { note: 'все прежние проверки сброшены' });
      return commit(state, row.id, { status: row.changeWork.status });
    },

    /** proto changeTask / changeNewBox. */
    async setChangeTask(request: ChangeWorkRequest = {}) {
      const { done, newBox } = request;
      const index = request.index as number;
      const { state, row, actorId } = techCommand(request, taskReason);
      const work = row.changeWork;
      if (newBox !== undefined) {
        if (!work.wasSealed || typeof newBox !== 'boolean')
          throw new ApiError('VALIDATION', 'Новая коробка нужна только для вскрытого комплекта');
        work.newBox = newBox;
      } else {
        if (!Number.isInteger(index) || !work.tasks?.[index] || typeof done !== 'boolean')
          throw new ApiError('VALIDATION', 'Неизвестное задание');
        work.checks = { ...(work.checks || {}), [index]: done };
        work.technicalComplete = false;
        audit(row, actorId, done ? 'task-done' : 'task-undone', { task: work.tasks[index] });
      }
      work.physicalStarted = true;
      if (work.kind === 'update')
        reconcileUpdateTechnical(state, row, actorId, finishGate(state, row, actorId, flow), at());
      return commit(state, row.id, {});
    },

    /**
     * proto finishChangeWork: задания выполнены, позиции завершены, лишних нет, итоговая
     * проверка готова (finishGate мастера) → технически завершено; далее согласованное
     * продолжение (continueVersionWork) либо упаковка после всех решений.
     */
    async finishChangeWork(request: ChangeWorkRequest = {}) {
      const { state, row, actorId } = techCommand(request, (s, r, role, actor) =>
        finishTechnicalReason(s, r, role, actor, r && finishGate(s, r, actor, flow).gate),
      );
      const next = finishTechnical(row, { at: at() });
      audit(row, actorId, 'technical-complete', { note: 'без промежуточного пломбирования' });
      if (next === 'continue')
        guarded(() => continueVersionWork(state, row, { actorId, at: at() }));
      const waiting = next !== 'continue' && Boolean(pendingVersionDecision(row, state.templates));
      return commit(state, row.id, {
        status: row.changeWork.status,
        next: next === 'continue' ? 'continued' : waiting ? 'decision' : 'packing',
        message: waiting ? TEXT.waitDecision : '',
      });
    },

    /** proto continueVersionWork. */
    async continueVersionWork(request: ChangeWorkRequest = {}) {
      const { state, row, actorId } = techCommand(request, continueReason);
      const from = row.changeWork.id;
      guarded(() => continueVersionWork(state, row, { actorId, at: at() }));
      audit(row, actorId, 'continue', { from, to: row.changeWork.target.version });
      return commit(state, row.id, { workId: row.changeWork.id, status: row.changeWork.status });
    },

    /** proto cancelChangeWork: только инженер и только до начала изменений. */
    async cancelChangeWork(request: ChangeWorkRequest = {}) {
      const { role, roles, actorId } = request;
      const { state, row } = begin(request);
      const reason = cancelReason(row, role, roles);
      if (reason)
        throw new ApiError(engineerCapable({ role, roles }) ? 'BLOCKED' : 'FORBIDDEN', reason);
      guarded(() => cancelWork(state, row, { at: at() }));
      audit(row, actorId, 'cancel', { note: 'до изменений' });
      return commit(state, row.id, { status: STATUS.canceled });
    },
  };
}
