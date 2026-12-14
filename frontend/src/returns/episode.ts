import type { Row } from '../types/domain.ts';
import { trackStepResets } from '../assembly_finish/step-journal.ts';
import type { JournalContext } from '../assembly_finish/step-journal.ts';
export const pauseReasons = Object.freeze([
  'Нет оборудования',
  'Неисправность',
  'Решение инженера',
  'Прочее',
]);
export const workTypes = Object.freeze(['По шаблону', 'Сервисные']);
export const manualRework = (row: Row) =>
  row?.returnToWork?.kind === 'manual' && row.returnToWork.status === 'Активен';
// Один признак для команды и проекции: назначенная и приостановленная доработки не подходят.
export const reworkInProgress = (row: Row) =>
  row?.kitStatus === 'K7' && row.started === true && !row.paused && !row.shipped && !row.sealed;
/** Причина возврата этапа при замене устройства: доработка, сервис или обычная сборка. */
export const replaceReason = (row: Row) =>
  reworkInProgress(row)
    ? 'rework-replace'
    : row?.workCase?.kind === 'service'
      ? 'service-reset'
      : 'assembly-replace';
export const reportReady = (r: { workList?: string; workTypes?: string[] } | null | undefined) =>
  Boolean(r?.workList?.trim() && r.workTypes?.some((type) => workTypes.includes(type)));

export function beginPhysicalRework(row: Row, { actorId, at, revision }: JournalContext) {
  if (!manualRework(row) || row.returnToWork!.startedAt) return;
  const resets = trackStepResets(row);
  row.returnToWork!.startedAt = at;
  row.sealed = false;
  row.started = true;
  row.paused = false;
  delete row.packing;
  delete row.finalChecks;
  row.phase = 'tests';
  resets({ actorId, at, revision }, 'начата доработка комплекта');
}
