export const OWNER_REQUIRED = 'INSTALLER_REQUIRED';
export const OWNER_LOCKED = 'INSTALLER_LOCKED';
export const ownerRequiredText = 'Укажите наладчика: оставить комплект без исполнителя нельзя';
export const ownerLockedText = 'Готовый комплект нельзя переназначить';

export function recordOwner(row, entry, ApiError) {
  if (!entry.workerId && !(entry.action === 'release' && entry.previousWorkerId))
    throw new ApiError(OWNER_REQUIRED, ownerRequiredText);
  if (row.assignmentHistory !== undefined && !Array.isArray(row.assignmentHistory))
    throw new ApiError('CORRUPT', 'Повреждена история назначений');
  row.assignmentHistory = [...(row.assignmentHistory || []), entry];
}

// Сохранённое имя при готовности не меняется вслед за справочником или сервисной заявкой.
export function assembledWorker(row, staff = []) {
  const event = row.assignmentHistory?.findLast?.((item) => item?.action === 'assembled');
  if (event?.workerName) return event.workerName;
  if (row.readySnapshot?.worker) return row.readySnapshot.worker;
  const id =
    event?.workerId || row.finishHistory?.findLast?.((item) => item?.to === 'sealed')?.actorId;
  return id
    ? staff.find((person) => person.id === id)?.name || 'Исполнитель не подтверждён'
    : 'Исполнитель не подтверждён';
}
