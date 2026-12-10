import { engineerCapable } from './users_object/rules.mjs';

export const templateStates = {
  none: 'Не назначен',
  applied: 'Применён',
  decision: 'Требуется решение инженера',
  rework: 'Назначена доработка',
  keep: 'Оставлена прежняя версия',
  replacement: 'Назначена замена шаблона',
  frozen: 'Зафиксирован у жителя',
};

import {
  assignConfig,
  createWork,
  diffOf,
  intervention,
  replacePlannedVersionWork,
} from './change_work/engine.mjs';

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
    .find(
      (item) => !item.canceled && item.family === target.family && item.version === target.version,
    );
}

// К5/К9 не участвуют в публикации. У открытого эпизода пломба или отгрузка
// могут сохраняться: именно эпизод, а не эти признаки, возвращает квартиру в очередь.
export function outsideVersionQueue(row) {
  if (!row.sealed && !row.shipped && !['K5', 'K9'].includes(row.kitStatus)) return false;
  return (
    !serviceOpenFor(row) &&
    !row.rework &&
    row.returnToWork?.status !== 'Активен' &&
    !(
      ['rework', 'service'].includes(row.workCase?.kind) &&
      !closedService.includes(row.workCase.status)
    )
  );
}

export function pendingVersionDecision(row, templates) {
  const current = configuration(row, templates);
  if (!current || row.resident || outsideVersionQueue(row)) return null;
  const work = activeChange(row) ? row.changeWork : null;
  // proto versionDecisionRequired: при активной замене шаблона решение по версии не требуется.
  if (work?.kind === 'replace') return null;
  const reference = work ? work.nextTarget?.template || work.target : current;
  if (!reference?.family || reference.obj !== row.obj) throw new Error('Повреждено задание версии');
  const latest = latestPublishedVersion(templates, row.obj, reference.family);
  if (!latest || latest.version <= reference.version) return null;
  const kept = keptDecision(row, latest);
  return kept?.choice === 'keep' && kept.reason?.trim() ? null : latest;
}

export const serviceDecisionWait = (row, services = []) =>
  services.some(
    (s) => s.apt === row?.id && s.kind === 'request' && s.status === 'На подтверждении',
  ) ||
  (row?.workCase?.kind === 'service'
    ? row.workCase.status === 'На подтверждении'
    : row?.kitStatus === 'K10');
export const approvalWaitText = 'Решение по версии доступно после одобрения сервисной заявки';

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

/** proto `hasBegun(a)` дословно. */
export function hasBegun(row) {
  return Boolean(
    row.started ||
      row.sealed ||
      row.shipped ||
      Object.keys(row.bound || {}).length ||
      Object.keys(row.workflow?.steps || {}).length,
  );
}

const closedService = ['Закрыто', 'Отозвано', 'Завершена', 'Отклонена', 'Отозвана', 'Отменена'];

/**
 * proto `serviceFor(a)`: открытая заявка этой квартиры в журнале state.services. В модели
 * кабинета то же представлено флагом/объектом row.service (создаётся вместе с changeWork).
 */
export function serviceOpenFor(row, services = []) {
  // Журнал читается всегда (как serviceFor); проекция строки – дополнительный признак.
  const ledger = (Array.isArray(services) ? services : []).some(
    (item) => item?.apt === row.id && !closedService.includes(item.status),
  );
  if (ledger) return true;
  if (row.service && typeof row.service === 'object')
    return !closedService.includes(row.service.status);
  return Boolean(row.service);
}

/** proto `activeChange(a)`; row.rework и открытый row.workCase – её представление в кабинете. */
function changeOpen(row) {
  return (
    activeChange(row) ||
    Boolean(row.rework) ||
    Boolean(row.workCase && !closedService.includes(row.workCase.status))
  );
}

/**
 * Единое правило автообновления 8.12 (commitPublish, syncUnstartedConfigurations):
 * не у жителя, !hasBegun, !serviceFor, !activeChange. paused/pending в 8.12 всегда идут
 * со started и отдельно не проверяются.
 */
export function mayAutoUpdate(row, services = []) {
  return !row.resident && !hasBegun(row) && !serviceOpenFor(row, services) && !changeOpen(row);
}

/** proto `assignConfig(a, t, false)`. */
export function assignUnstarted(row, t) {
  row.tpl = t.id;
  row.version = t.version;
  row.snapshot = clone(t);
  delete row.snapshot.revision;
  delete row.snapshot.layoutBehind;
  for (const key of [
    'layoutNote',
    'layoutPending',
    'templateDecision',
    'templateReason',
    'targetTpl',
    'workflow',
  ])
    delete row[key];
  row.bound = {};
  row.checks = {};
  row.physicalIdentities = {};
  row.started = false;
  row.paused = false;
  row.sealed = false;
}

/**
 * proto `syncUnstartedConfigurations`, ограниченный объектом и семейством выпуска:
 * чужие объекты и семейства не трогаются.
 */
export function synchronizeUnstarted(state, { objectId, family }) {
  if (typeof objectId !== 'string' || typeof family !== 'string')
    throw new Error('Не указан объект или семейство');
  const next = clone(state);
  for (const row of next.rows) {
    if (row.obj !== objectId) continue;
    const current = configuration(row, next.templates);
    if (!current || current.family !== family || !mayAutoUpdate(row, next.services)) continue;
    const latest = latestPublishedVersion(next.templates, row.obj, current.family);
    if (!latest || latest.version <= current.version) continue;
    assignUnstarted(row, latest);
  }
  return next;
}

function authorize(role, roles) {
  if (!engineerCapable({ role, roles }))
    throw new Error('Решения по шаблонам доступны только инженеру');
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
  return synchronizeUnstarted(next, { objectId: draft.obj, family: draft.family });
}

/**
 * proto applyVersionDecision / commitChange(kind='update') / commitKeepVersion (v8.12).
 * apply:
 *  – активная назначенная и физически не начатая работа → replacePlannedVersionWork
 *    (сводная разница от фактической конфигурации; без вмешательства — применяется сразу);
 *  – начатая/применённая работа → согласованное продолжение nextTarget, текущее задание
 *    не меняется до безопасной точки;
 *  – нет работы и разница без вмешательства наладчика → «Применить без работ»
 *    (assignConfig keep=true: результаты и физические привязки сохраняются);
 *  – иначе — работа kind 'update' с разницей configDiff и контекстом (сервис/доработка/сборка).
 * keep: обоснование обязательно; снимает совпадающее согласованное продолжение.
 */
export function decideVersion(
  state,
  {
    role,
    roles,
    rowId,
    choice,
    reason = '',
    actorId = role,
    actorName,
    at = new Date().toISOString(),
  },
) {
  authorize(role, roles);
  const next = clone(state);
  const row = next.rows.find((item) => item.id === rowId);
  if (!row) throw new Error('Квартира не найдена');
  const target = pendingVersionDecision(row, next.templates);
  if (!target) throw new Error('Нет актуального решения по версии');
  if (serviceDecisionWait(row, next.services)) throw new Error(approvalWaitText);
  if (!['apply', 'keep'].includes(choice)) throw new Error('Неизвестное решение');
  if (typeof reason !== 'string') throw new Error('Обоснование должно быть строкой');
  if (choice === 'keep' && !reason.trim()) throw new Error('Укажите обоснование сохранения версии');
  const entry = {
    fromVersion: configuration(row, next.templates)?.version,
    family: target.family,
    version: target.version,
    target: target.id,
    choice,
    reason: reason.trim(),
    by: actorId,
    at,
  };
  row.versionDecisions = [...(row.versionDecisions || []), entry];
  if (row.workCase?.kind === 'service') {
    const request = next.services?.find((s) => s.id === row.workCase.serviceId && s.apt === row.id);
    if (request) {
      entry.episodeId = request.id;
      if (choice === 'apply') request.byTemplate = true;
    }
  }
  if (row.returnToWork?.kind === 'manual' && row.returnToWork.status === 'Активен') {
    const r = row.returnToWork;
    entry.episodeId = r.id;
    if (choice === 'apply') {
      r.byTemplate = true;
      r.workTypes = [...new Set([...(r.workTypes || []), 'По шаблону'])];
    }
  }
  if (choice === 'keep') {
    if (row.changeWork?.nextTarget?.template.id === target.id) delete row.changeWork.nextTarget;
    return next;
  }
  if (activeChange(row)) {
    const work = row.changeWork;
    if (work.status === 'Назначена' && !work.physicalStarted) {
      const replaced = replacePlannedVersionWork(next, row, target, { actorId, at });
      entry.workId = replaced.id;
      if (replaced.status === 'Завершена') entry.withoutWorks = true;
      return next;
    }
    entry.queued = true;
    work.nextTarget = { template: clone(target), by: actorId, at };
    row.targetTpl = target.id;
    return next;
  }
  const current = configuration(row, next.templates);
  const diff = diffOf(current, target);
  if (!intervention(diff)) {
    entry.withoutWorks = true;
    assignConfig(row, target, true);
    return next;
  }
  const work = createWork(next, row, {
    kind: 'update',
    target,
    diff,
    reason: 'Применение версии v' + target.version + (target.reason ? ': ' + target.reason : ''),
    actorId,
    actorName,
    at,
  });
  entry.workId = work.id;
  return next;
}
