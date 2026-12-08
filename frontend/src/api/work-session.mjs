import { workers } from '../domain.mjs';
import { configuration, projectTemplateState } from '../template-versions.mjs';

export function activeApartment(state, actorId, exceptId) {
  return state.rows.find((item) => {
    if (item.id === exceptId) return false;
    const ordinary =
      item.worker === actorId &&
      (item.pending ||
        (item.started && !item.paused && !item.sealed && !item.shipped && !item.resident));
    const service =
      (item.workCase?.workerId || item.worker) === actorId && item.workCase?.status === 'В работе';
    return ordinary || service;
  });
}

export function workSessionReason(state, row, actorId, action) {
  if (!workers.some((worker) => worker.id === actorId)) return 'Неизвестный демоаккаунт наладчика';
  if (!row) return 'Квартира не найдена';
  if (row.worker !== actorId) return 'Действие доступно только назначенному наладчику';
  if (!['pause', 'resume'].includes(action)) return 'Неизвестное действие';
  if (row.resident || row.shipped || row.sealed) return 'Обычная сборка уже завершена';
  if (row.service || row.rework || row.workCase || row.changeWork) {
    return 'Работы по изменению и сервису выполняются в отдельном контексте';
  }
  if (row.started !== true) return 'Сборка ещё не начата';
  if (row.paused != null && typeof row.paused !== 'boolean') return 'Некорректное состояние паузы';
  if (row.pending) return 'Сначала завершите операцию и выясните её фактический результат';
  if (action === 'pause') return row.paused ? 'Работа уже приостановлена' : '';
  if (!row.paused) return 'Работа не приостановлена';
  if (row.problem) return 'Сначала устраните блокирующую проблему';
  if (!configuration(row, state.templates)) return 'Не назначен опубликованный шаблон';
  if (projectTemplateState(row, state.templates).blocksFinalization) {
    return 'Сначала решение инженера по версии шаблона';
  }
  const occupied = activeApartment(state, actorId, row.id);
  return occupied
    ? `Сначала завершите или безопасно приостановите квартиру ${occupied.number}`
    : '';
}

export function createWorkSessionMethods({ read, save, ApiError }) {
  return {
    async changeWorkSession({ role, actorId, rowId, action, expectedRevision } = {}) {
      if (role !== 'tech') {
        throw new ApiError('FORBIDDEN', 'Рабочее действие доступно только наладчику');
      }
      const state = read();
      if (expectedRevision !== state.revision) {
        throw new ApiError('CONFLICT', 'Данные изменились. Повторите рабочее действие.');
      }
      const row = state.rows.find((item) => item.id === rowId);
      const reason = workSessionReason(state, row, actorId, action);
      if (reason) throw new ApiError('BLOCKED', reason);
      if (row.workSessionHistory !== undefined && !Array.isArray(row.workSessionHistory)) {
        throw new ApiError('CORRUPT', 'Повреждена история рабочих действий');
      }
      if (!Number.isSafeInteger(state.revision + 1)) {
        throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
      }
      state.revision++;
      row.paused = action === 'pause';
      row.workSessionHistory = [
        ...(row.workSessionHistory || []),
        {
          action,
          actorId,
          revision: state.revision,
          at: new Date().toISOString(),
          templateId: row.tpl,
          templateVersion: row.version,
        },
      ];
      save(state);
      return { revision: state.revision, rowId, actorId, action };
    },
  };
}
