import { safePointReason } from './pairing-pause.mjs';
import { workers } from '../domain.mjs';
import { objectTechnicians } from './object-technicians.mjs';
import { activeChange, configuration, projectTemplateState } from '../template-versions.mjs';

export function selfAssignmentReason(row, catalog, actorId, staff = workers) {
  if (!staff.some((worker) => worker.id === actorId)) return 'Выберите демоаккаунт наладчика';
  if (!row) return 'Квартира не найдена';
  if (row.resident) return 'Комплект у жителя';
  if (row.shipped) return 'После отгрузки назначение выполняется через сервис';
  if (row.worker) return 'Квартира уже назначена исполнителю';
  if (row.sealed) return 'Комплект уже собран';
  if (row.service || row.rework || row.workCase || activeChange(row)) {
    return 'Исполнитель назначается в контексте сервиса или изменения';
  }
  if (safePointReason(null, row)) return safePointReason(null, row);
  if (row.started || row.paused) return 'Начатую квартиру передаёт уполномоченный сотрудник';
  if (row.problem) return 'Сначала устраните блокирующую проблему';
  if (!configuration(row, catalog)) return 'Сначала назначьте опубликованный шаблон';
  if (projectTemplateState(row, catalog).blocksFinalization)
    return 'Сначала решение по версии шаблона';
  return '';
}

export function createSelfAssignmentMethods({ read, save, ApiError }) {
  return {
    async takeAvailableApartment({ role, actorId, rowId, expectedRevision }) {
      if (role !== 'tech') {
        throw new ApiError('FORBIDDEN', 'Самоназначение доступно только наладчику');
      }
      const state = read();
      const row = state.rows.find((item) => item.id === rowId);
      const staff = objectTechnicians(state, row?.obj);
      if (typeof rowId !== 'string' || !rowId || !staff.some((item) => item.id === actorId)) {
        throw new ApiError('VALIDATION', 'Укажите квартиру и допустимый демоаккаунт наладчика');
      }
      if (expectedRevision !== state.revision) {
        throw new ApiError('CONFLICT', 'Данные изменились. Повторите самоназначение.');
      }
      const reason = selfAssignmentReason(row, state.templates, actorId, staff);
      if (reason) throw new ApiError('BLOCKED', reason);
      if (!Number.isSafeInteger(state.revision + 1)) {
        throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
      }
      if (row.assignmentHistory !== undefined && !Array.isArray(row.assignmentHistory)) {
        throw new ApiError('CORRUPT', 'Повреждена история назначений');
      }
      state.revision++;
      row.worker = actorId;
      row.assignmentHistory = [
        ...(row.assignmentHistory || []),
        {
          action: 'self-assign',
          actorId,
          workerId: actorId,
          revision: state.revision,
          at: new Date().toISOString(),
        },
      ];
      save(state);
      return { revision: state.revision, rowId, actorId };
    },
  };
}
