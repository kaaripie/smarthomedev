import type { Row, StoreDeps, Template } from '../types/domain.ts';
import { safePointReason } from './pairing-pause.ts';
import { workers } from '../domain.ts';
import { objectTechnicians } from './object-technicians.ts';
import { activeChange, configuration } from '../template-versions.ts';

export function selfAssignmentReason(
  row: Row | undefined,
  catalog: Template[],
  actorId: string,
  staff: Array<{ id: string }> = workers,
) {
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
  return '';
}

export interface TakeApartmentRequest {
  role?: string;
  actorId: string;
  rowId?: unknown;
  expectedRevision?: unknown;
}

export function createSelfAssignmentMethods({ read, save, ApiError }: StoreDeps) {
  return {
    async takeAvailableApartment({ role, actorId, rowId, expectedRevision }: TakeApartmentRequest) {
      if (role !== 'tech') {
        throw new ApiError('FORBIDDEN', 'Самоназначение доступно только наладчику');
      }
      const state = read();
      const row = state.rows.find((item) => item.id === rowId);
      const staff = objectTechnicians(state, row?.obj as string);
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
      // selfAssignmentReason отклоняет отсутствующую строку.
      const found = row as Row;
      if (found.assignmentHistory !== undefined && !Array.isArray(found.assignmentHistory)) {
        throw new ApiError('CORRUPT', 'Повреждена история назначений');
      }
      state.revision++;
      found.worker = actorId;
      found.assignmentHistory = [
        ...(found.assignmentHistory || []),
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
