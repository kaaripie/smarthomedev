export const pauseReasons = Object.freeze([
  'Нет оборудования',
  'Неисправность',
  'Решение инженера',
  'Прочее',
]);
export const workTypes = Object.freeze(['По шаблону', 'Сервисные']);
export const manualRework = (row) =>
  row?.returnToWork?.kind === 'manual' && row.returnToWork.status === 'Активен';
export const reportReady = (r) =>
  Boolean(r?.workList?.trim() && r.workTypes?.some((type) => workTypes.includes(type)));

export function beginPhysicalRework(row, at) {
  if (!manualRework(row) || row.returnToWork.startedAt) return;
  row.returnToWork.startedAt = at;
  row.sealed = false;
  row.started = true;
  row.paused = false;
  delete row.packing;
  delete row.finalChecks;
  row.phase = 'tests';
}
