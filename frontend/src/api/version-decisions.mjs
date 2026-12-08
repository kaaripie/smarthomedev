import {
  activeChange,
  configuration,
  decideVersion,
  pendingVersionDecision,
  projectTemplateState,
} from '../template-versions.mjs';
import { migrateRegistryState } from './registry-state.mjs';
import {
  LinkedServiceError,
  openLinkedServiceRequest,
} from '../shipments_service/service-linked.mjs';
import { engineerCapable } from '../users_object/rules.mjs';

const clone = (value) => structuredClone(value);
const caseKind = (row) => (row.shipped ? 'service' : row.sealed ? 'rework' : 'assembly');

function caseMatches(row) {
  const item = row.workCase;
  const kind = caseKind(row);
  const status = kind === 'service' ? 'На подтверждении' : 'Ожидает начала';
  return (
    item &&
    item.id === `wc-${row.changeWork.id}` &&
    item.workId === row.changeWork.id &&
    item.rowId === row.id &&
    item.obj === row.obj &&
    item.kind === kind &&
    item.status === status &&
    item.requiresRepack === (kind === 'rework') &&
    (kind !== 'service' || row.service === true) &&
    (kind !== 'rework' || row.rework === true)
  );
}

export function createVersionDecisionMethods({
  read,
  save,
  ApiError,
  now = () => new Date().toISOString(),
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
  }) {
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
    if (choice === 'apply') {
      if (activeChange(row)) {
        const current = configuration(row, state.templates);
        const source = row.changeWork.source;
        if (!caseMatches(row) || source.id !== current.id || source.version !== current.version) {
          throw new ApiError('UNSUPPORTED', 'Сначала перенесите контекст существующих работ');
        }
      } else if (row.service || row.rework || row.workCase) {
        throw new ApiError('UNSUPPORTED', 'Нельзя подменить существующий сервис или доработку');
      } else if (!(row.started || row.paused || row.sealed || row.shipped || row.pending)) {
        throw new ApiError('CONFLICT', 'Неначатая квартира требует синхронизации при публикации');
      }
    }
    let next;
    try {
      next = decideVersion(state, { role, roles, rowId, choice, reason });
    } catch (error) {
      throw new ApiError('VALIDATION', error.message);
    }
    const updated = next.rows.find((item) => item.id === rowId);
    if (choice === 'apply' && !activeChange(row)) {
      const kind = caseKind(row);
      const id = `wc-${updated.changeWork.id}`;
      if (next.rows.some((item) => item.workCase?.id === id)) {
        throw new ApiError('CONFLICT', 'Идентификатор контекста работ уже занят');
      }
      if (kind !== 'service')
        updated.workCase = {
          id,
          obj: row.obj,
          rowId,
          workId: updated.changeWork.id,
          kind,
          status: kind === 'service' ? 'На подтверждении' : 'Ожидает начала',
          requiresRepack: kind === 'rework',
        };
      if (kind === 'rework') updated.rework = true;
      if (kind === 'service') {
        // Отгруженный комплект (эталон commitChange): работа требует сервисной заявки
        // origin «Интегратор», место «Стенд», решает застройщик. Заявка – источник истины,
        // workCase/service – её зеркало (serviceId).
        try {
          openLinkedServiceRequest(next, {
            rowId,
            workId: updated.changeWork.id,
            problem: `Применение версии v${target.version}`,
            actorId: actorId || role,
            actorName: displayName || actorId || role,
            at: now(),
          });
        } catch (error) {
          if (error instanceof LinkedServiceError) throw new ApiError('CONFLICT', error.message);
          throw error;
        }
      }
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
    async previewTemplateVersionDecision(request) {
      const { state, next, row, target } = plan(request);
      const proposed = next.rows.find((item) => item.id === row.id);
      const item = proposed.workCase;
      return clone({
        revision: state.revision,
        rowId: row.id,
        choice: request.choice,
        source: configuration(row, state.templates),
        target,
        changesConfiguration: false,
        preservesExistingWork: Boolean(activeChange(row)),
        work:
          request.choice === 'apply'
            ? {
                action: activeChange(row) ? 'continue' : 'create',
                kind: item.kind,
                status: item.status,
                requiresRepack: item.requiresRepack,
                requiresDeveloperConfirmation: item.kind === 'service',
              }
            : null,
      });
    },
    async decideTemplateVersion(request) {
      const { next, row } = plan(request);
      const updated = next.rows.find((item) => item.id === row.id);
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
