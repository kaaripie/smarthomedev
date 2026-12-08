export const templateStates = {
  none: 'Не назначен',
  applied: 'Применён',
  decision: 'Требуется решение инженера',
  rework: 'Назначена доработка',
  keep: 'Оставлена прежняя версия',
  replacement: 'Назначена замена шаблона',
  frozen: 'Зафиксирован у жителя',
};

const clone = (value) => structuredClone(value);
const closed = ['Завершена', 'Отменена'];
export const activeChange = (row) =>
  Boolean(row.changeWork && !closed.includes(row.changeWork.status));

export function configuration(row, templates) {
  const current =
    row.snapshot || templates.find((item) => item.id === row.tpl && item.version === row.version);
  return current?.published === true &&
    current.obj === row.obj &&
    current.id === row.tpl &&
    current.version === row.version
    ? current
    : null;
}

export function latestPublishedVersion(templates, obj, family) {
  return templates
    .filter((item) => item.published === true && item.obj === obj && item.family === family)
    .reduce((latest, item) => (!latest || item.version > latest.version ? item : latest), null);
}

function keptDecision(row, target) {
  return [...(row.versionDecisions || [])]
    .reverse()
    .find((item) => item.family === target.family && item.version === target.version);
}

export function pendingVersionDecision(row, templates) {
  const current = configuration(row, templates);
  if (!current || row.resident) return null;
  const work = activeChange(row) ? row.changeWork : null;
  const reference = work ? work.nextTarget?.template || work.target : current;
  if (!reference?.family || reference.obj !== row.obj) throw new Error('Повреждено задание версии');
  const latest = latestPublishedVersion(templates, row.obj, reference.family);
  if (!latest || latest.version <= reference.version) return null;
  const kept = keptDecision(row, latest);
  return kept?.choice === 'keep' && kept.reason?.trim() ? null : latest;
}

export function projectTemplateState(row, templates) {
  const current = configuration(row, templates);
  const work = activeChange(row) ? row.changeWork : null;
  const pending = pendingVersionDecision(row, templates);
  const latest = current && latestPublishedVersion(templates, row.obj, current.family);
  const kept = latest && keptDecision(row, latest);
  let key = 'applied';
  if (!current) key = 'none';
  else if (row.resident) key = 'frozen';
  else if (pending) key = 'decision';
  else if (work) key = work.kind === 'replace' ? 'replacement' : 'rework';
  else if (latest?.version > current.version && kept?.choice === 'keep' && kept.reason?.trim())
    key = 'keep';
  return {
    key,
    label: templateStates[key],
    version: current?.version ?? null,
    pendingVersion: pending?.version ?? null,
    continuation: work?.nextTarget?.template.version ?? null,
    reason: key === 'keep' ? kept.reason : '',
    blocksFinalization: ['decision', 'rework', 'replacement'].includes(key),
  };
}

function mayAutoUpdate(row) {
  return !(
    row.started ||
    row.paused ||
    row.sealed ||
    row.shipped ||
    row.resident ||
    row.pending ||
    row.service ||
    row.rework ||
    activeChange(row)
  );
}

export function synchronizeUnstarted(state) {
  const next = clone(state);
  for (const row of next.rows) {
    const current = configuration(row, next.templates);
    if (!current || !mayAutoUpdate(row)) continue;
    const latest = latestPublishedVersion(next.templates, row.obj, current.family);
    if (!latest || latest.version <= current.version) continue;
    row.tpl = latest.id;
    row.version = latest.version;
    row.snapshot = clone(latest);
  }
  return next;
}

function authorize(role) {
  if (role !== 'engineer') throw new Error('Решения по шаблонам доступны только инженеру');
}

export function publishVersion(state, { role, templateId }) {
  authorize(role);
  const next = clone(state);
  const draft = next.templates.find((item) => item.id === templateId);
  if (!draft || draft.published !== false) throw new Error('Выберите черновик');
  if (!draft.obj || !draft.family || !Number.isSafeInteger(draft.version) || draft.version < 1)
    throw new Error('Некорректная версия');
  const latest = latestPublishedVersion(next.templates, draft.obj, draft.family);
  if (latest && draft.version <= latest.version) throw new Error('Версия должна возрастать');
  draft.published = true;
  return synchronizeUnstarted(next);
}

export function decideVersion(state, { role, rowId, choice, reason = '' }) {
  authorize(role);
  const next = clone(state);
  const row = next.rows.find((item) => item.id === rowId);
  if (!row) throw new Error('Квартира не найдена');
  const target = pendingVersionDecision(row, next.templates);
  if (!target) throw new Error('Нет актуального решения по версии');
  if (!['apply', 'keep'].includes(choice)) throw new Error('Неизвестное решение');
  if (typeof reason !== 'string') throw new Error('Обоснование должно быть строкой');
  if (choice === 'keep' && !reason.trim())
    throw new Error('Укажите обоснование сохранения версии');
  row.versionDecisions = [
    ...(row.versionDecisions || []),
    { family: target.family, version: target.version, choice, reason: reason.trim() },
  ];
  if (choice === 'keep') return next;
  if (activeChange(row)) {
    row.changeWork.nextTarget = { template: clone(target) };
    return next;
  }
  const used = new Set(next.rows.map((item) => item.changeWork?.id));
  let sequence = next.workSequence ?? 0;
  if (!Number.isSafeInteger(sequence) || sequence < 0) throw new Error('Повреждён счётчик заданий');
  do {
    sequence++;
    if (!Number.isSafeInteger(sequence)) throw new Error('Исчерпан счётчик заданий');
  } while (used.has(`tw${sequence}`));
  next.workSequence = sequence;
  row.changeWork = {
    id: `tw${sequence}`,
    kind: 'update',
    status: 'Назначена',
    source: clone(configuration(row, next.templates)),
    target: clone(target),
  };
  return next;
}
