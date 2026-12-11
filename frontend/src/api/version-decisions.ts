import type { ApiErrorClass, CabinetState, Role, Row } from '../types/domain.ts';
import {
  activeChange,
  configuration,
  decideVersion,
  pendingVersionDecision,
  projectTemplateState,
  serviceDecisionWait,
  approvalWaitText,
} from '../template-versions.ts';
import { migrateRegistryState } from './registry-state.ts';
import { engineerCapable } from '../users_object/rules.ts';
import { ChangeWorkError, manualVersionEpisode, workCaseKind } from '../change_work/engine.ts';

const clone = <T>(value: T): T => structuredClone(value);

/** Тело previewTemplateVersionDecision / decideTemplateVersion (поля сессии добавляет сервер). */
export interface VersionDecisionRequest {
  role: Role;
  roles?: Role[];
  actorId?: string;
  displayName?: string;
  rowId?: unknown;
  targetId?: unknown;
  choice?: 'apply' | 'keep' | string;
  reason?: string;
  expectedRevision?: number;
}

function workPreview(row: Row, proposed: Row) {
  const action = applyAction(row, proposed);
  // Кроме веток «без работ» решение создаёт или продолжает работу: changeWork задан.
  const work = proposed.changeWork!;
  if (action === 'without-works' || action === 'replace-without-works') {
    return { action, kind: null, status: null, requiresRepack: false };
  }
  const item = proposed.workCase?.workId === work.id ? proposed.workCase : null;
  const kind = item?.kind || workCaseKind(row);
  return {
    action,
    kind,
    status: action === 'continue' ? work.status : item?.status || work.status,
    workStatus: work.status,
    continuation: action === 'continue' ? work.nextTarget!.template.version : null,
    requiresRepack: kind === 'rework',
  };
}

/** Что сделает «Применить новую» (proto applyVersionDecision), до изменения состояния. */
function applyAction(row: Row, proposed: Row) {
  if (activeChange(row)) {
    const work = row.changeWork;
    if (work.status === 'Назначена' && !work.physicalStarted)
      return proposed.changeWork!.status === 'Завершена' ? 'replace-without-works' : 'replace';
    return 'continue';
  }
  if (
    proposed.changeWork?.id !== row.changeWork?.id &&
    (row.service || row.returnToWork?.status === 'Активен')
  )
    return 'extend';
  return proposed.changeWork?.id && proposed.changeWork.id !== row.changeWork?.id
    ? 'create'
    : 'without-works';
}

export function createVersionDecisionMethods({
  read,
  save,
  ApiError,
  now = () => new Date().toISOString(),
}: {
  read: () => CabinetState;
  save: (state: CabinetState) => void;
  ApiError: ApiErrorClass;
  now?: () => string;
}) {
  function plan({
    role,
    roles,
    actorId,
    displayName,
    rowId,
    targetId,
    choice,
    reason = '',
    expectedRevision,
  }: VersionDecisionRequest) {
    // v8.12 allow('engineer'): роль инженера среди ролей учётной записи (roles — от сессии).
    if (!engineerCapable({ role, roles })) {
      throw new ApiError('FORBIDDEN', 'Решения по шаблонам доступны только инженеру');
    }
    if (typeof rowId !== 'string' || !rowId || typeof targetId !== 'string' || !targetId) {
      throw new ApiError('VALIDATION', 'Укажите квартиру и целевую версию');
    }
    const state = read();
    if (expectedRevision !== state.revision) {
      throw new ApiError('CONFLICT', 'Данные изменились. Повторите решение.');
    }
    if (!Number.isSafeInteger(state.revision + 1)) {
      throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
    }
    const row = state.rows.find((item) => item.id === rowId);
    if (!row) {
      throw new ApiError('VALIDATION', 'Квартира не найдена');
    }
    const target = pendingVersionDecision(row, state.templates);
    if (!target || target.id !== targetId) {
      throw new ApiError('CONFLICT', 'Нет решения по указанной последней опубликованной версии');
    }
    if (serviceDecisionWait(row, state.services)) throw new ApiError('BLOCKED', approvalWaitText);
    if (choice === 'apply' && activeChange(row)) {
      // Целостность контекста: workCase принадлежит этой работе, а неначатая работа ещё
      // исходит из фактической конфигурации (иначе сводная разница была бы ложной).
      const work = row.changeWork;
      const current = configuration(row, state.templates);
      const planned = work.status === 'Назначена' && !work.physicalStarted;
      if (
        (row.workCase && row.workCase.workId !== work.id) ||
        (planned && (work.source?.id !== current?.id || work.source?.version !== current?.version))
      ) {
        throw new ApiError('UNSUPPORTED', 'Сначала перенесите контекст существующих работ');
      }
    }
    if (choice === 'apply' && !activeChange(row)) {
      if ((row.service || row.rework || row.workCase) && !manualVersionEpisode(state, row)) {
        throw new ApiError('UNSUPPORTED', 'Нельзя подменить существующий сервис или доработку');
      } else if (!(row.started || row.paused || row.sealed || row.shipped)) {
        throw new ApiError('CONFLICT', 'Неначатая квартира требует синхронизации при публикации');
      }
    }
    let next;
    try {
      next = decideVersion(state, {
        role,
        roles,
        rowId,
        choice: choice as string,
        reason,
        actorId: actorId || role,
        actorName: displayName || actorId || role,
        at: now(),
      });
    } catch (error) {
      if (error instanceof ChangeWorkError) throw new ApiError(error.code, error.message);
      throw new ApiError('VALIDATION', (error as Error).message);
    }
    next.revision++;
    try {
      next = migrateRegistryState(next);
    } catch {
      throw new ApiError('CORRUPT', 'Решение не сохранено: нарушена целостность состояния');
    }
    return { state, next, row, target };
  }

  return {
    async previewTemplateVersionDecision(request: VersionDecisionRequest) {
      const { state, next, row, target } = plan(request);
      // migrateRegistryState сохраняет все квартиры: строка есть в новом состоянии.
      const proposed = next.rows.find((item) => item.id === row.id)!;
      return clone({
        revision: state.revision,
        rowId: row.id,
        choice: request.choice,
        source: configuration(row, state.templates),
        target,
        preservesExistingWork:
          Boolean(activeChange(row)) && applyAction(row, proposed) === 'continue',
        changesConfiguration:
          request.choice === 'apply' &&
          (proposed.version !== row.version || proposed.tpl !== row.tpl),
        work: request.choice === 'apply' ? workPreview(row, proposed) : null,
      });
    },
    async decideTemplateVersion(request: VersionDecisionRequest) {
      const { next, row } = plan(request);
      // migrateRegistryState сохраняет все квартиры: строка есть в новом состоянии.
      const updated = next.rows.find((item) => item.id === row.id)!;
      const result = {
        revision: next.revision,
        rowId: row.id,
        templateState: projectTemplateState(updated, next.templates),
        workId: updated.changeWork?.id || null,
        workCaseId: updated.workCase?.id || null,
      };
      save(next);
      return clone(result);
    },
  };
}
