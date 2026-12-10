import { trackStepResets } from '../assembly_finish/step-journal.mjs';
export const pauseReasons = Object.freeze([
  'Нет оборудования',
  'Неисправность',
  'Решение инженера',
  'Прочее',
]);
export const workTypes = Object.freeze(['По шаблону', 'Сервисные']);
export const manualRework = (row) =>
  row?.returnToWork?.kind === 'manual' && row.returnToWork.status === 'Активен';
// Один признак для команды и проекции: назначенная и приостановленная доработки не подходят.
export const reworkInProgress = (row) =>
  row?.kitStatus === 'K7' && row.started === true && !row.paused && !row.shipped && !row.sealed;
export const reportReady = (r) =>
  Boolean(r?.workList?.trim() && r.workTypes?.some((type) => workTypes.includes(type)));

export function beginPhysicalRework(row, { actorId, at, revision }) {
  if (!manualRework(row) || row.returnToWork.startedAt) return;
  const resets = trackStepResets(row);
  row.returnToWork.startedAt = at;
  row.sealed = false;
  row.started = true;
  row.paused = false;
  delete row.packing;
  delete row.finalChecks;
  row.phase = 'tests';
  resets({ actorId, at, revision }, 'начата доработка комплекта');
}
