/**
 * Выпуск версии и отчёт об изменениях (proto.js v8.12: publishTemplate, commitPublish,
 * showVersionReport, assignConfig, hasBegun). Тексты – дословно.
 *
 * Операции работают с представлением templatesView(state) и ctx { person, now }:
 *  - previewTemplatePublish – проверка «Проверьте шаблон» или данные модалки «Выпуск версии vN»;
 *  - publishTemplate – выпуск с обязательным обоснованием и автообновлением неначатых квартир;
 *  - templateVersionReport – «Отчёт · <имя> vN».
 * Сохранённый черновик – единственный источник: несохранённые правки редактор сохраняет раньше.
 */
import { catalogV812, categoryOf } from '../template_editor/catalog.mjs';
import { validateTemplate } from '../template_editor/validate.mjs';
import { stripEmptyPinNotes } from '../template_editor/draft-model.mjs';
import { templateEditorScenarioHooks } from '../scenarios/v8_12.mjs';
import { assignUnstarted, configuration, mayAutoUpdate } from '../template-versions.mjs';
import { audit, stampModified } from './commands.mjs';
import { codeIssues, configDiff, previousVersion, REPORT_TEXTS, reportRows } from './report.mjs';
import {
  resolveTemplatesScope,
  resolveTemplatesWriteScope,
  TemplatesError,
} from './read-model.mjs';

export const REASON_MAX_LENGTH = 4000;

export const PUBLISH_TEXTS = Object.freeze({
  checkTitle: 'Проверьте шаблон',
  needHead: 'Нужна хотя бы одна голова',
  title: (version) => `Выпуск версии v${version}`,
  reasonLabel: 'Обоснование необходимости изменений (обязательно)',
  notice:
    'Неначатые квартиры на предыдущих версиях этого шаблона обновятся автоматически. По остальным инженер принимает отдельное решение. Переданные жителю квартиры не изменяются.',
  submit: 'Опубликовать',
  reasonRequired: 'Обоснование обязательно',
  reasonTooLong: 'Обоснование не должно превышать 4000 символов',
  published: (count) => `Версия опубликована. Автоматически обновлено: ${count}`,
  audit: (name, version, why, count) =>
    `Выпущена ${name} v${version}; основание: ${why}; автоматически обновлено неначатых квартир: ${count}`,
  reportTitle: (name, version) => `Отчёт · ${name} v${version}`,
});

const fail = (code, reason, message, details) => new TemplatesError(code, reason, message, details);
const copy = (value) => structuredClone(value);
let catalog = null;
const cat = () => (catalog ||= catalogV812());

function findVersion(view, objectId, templateId) {
  const t = view.templates.find((item) => item.id === templateId && item.obj === objectId);
  if (!t) throw fail('NOT_FOUND', 'TEMPLATE_NOT_FOUND', 'Шаблон не найден');
  return t;
}

function draftForPublish(view, ctx, input) {
  resolveTemplatesWriteScope(view, ctx.person, input?.objectId);
  const t = findVersion(view, input.objectId, input.templateId);
  if (t.published) throw fail('CONFLICT', 'TEMPLATE_PUBLISHED', 'Версия уже опубликована');
  return t;
}

/** Ошибки выпуска в порядке прототипа: validateTemplate, codeIssues, «Нужна хотя бы одна голова». */
export function publishIssues(view, t) {
  const draft = copy(t);
  stripEmptyPinNotes(draft);
  const errors = [
    ...validateTemplate(cat(), draft, {
      scenarioErrors: templateEditorScenarioHooks.scenarioErrors,
    }),
    ...codeIssues(draft, view.codeLedger?.[draft.family] || {}),
  ];
  const positions = draft.positions || [];
  if (!positions.length || !positions.some((p) => categoryOf(cat(), p) === 'head'))
    errors.push(PUBLISH_TEXTS.needHead);
  return [...new Set(errors)];
}

const baseOf = (view, t) => t.baseSnapshot || previousVersion(view.templates, t);

/**
 * Условие commitPublish 8.12: a.obj===obj && !a.resident && cfg(a)?.family===t.family &&
 * !hasBegun(a) && !serviceFor(a) && !activeChange(a) – общее правило template-versions#mayAutoUpdate.
 */
export function autoUpdatable(view, row, t) {
  if (row.obj !== t.obj || row.resident) return false;
  if (configuration(row, view.templates)?.family !== t.family) return false;
  return mayAutoUpdate(row, view.services);
}

export function previewTemplatePublish(view, ctx, input) {
  const t = draftForPublish(view, ctx, input);
  const errors = publishIssues(view, t);
  if (errors.length) return { ok: false, title: PUBLISH_TEXTS.checkTitle, errors };
  return {
    ok: true,
    title: PUBLISH_TEXTS.title(t.version),
    templateId: t.id,
    version: t.version,
    report:
      t.version > 1
        ? { title: REPORT_TEXTS.title, rows: reportRows(configDiff(cat(), baseOf(view, t), t)) }
        : null,
    reasonLabel: PUBLISH_TEXTS.reasonLabel,
    reasonMaxLength: REASON_MAX_LENGTH,
    notice: PUBLISH_TEXTS.notice,
    submit: PUBLISH_TEXTS.submit,
  };
}

export function publishTemplate(view, ctx, input) {
  const t = draftForPublish(view, ctx, input);
  const why = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!why) throw fail('VALIDATION', 'REASON_REQUIRED', PUBLISH_TEXTS.reasonRequired);
  if (why.length > REASON_MAX_LENGTH)
    throw fail('VALIDATION', 'REASON_TOO_LONG', PUBLISH_TEXTS.reasonTooLong);
  const problems = publishIssues(view, t);
  if (problems.length)
    throw fail('VALIDATION', 'TEMPLATE_INVALID', problems[0], { errors: problems });
  const at = ctx.now();
  const next = copy(t);
  stripEmptyPinNotes(next);
  next.published = true;
  delete next.layoutBehind;
  next.reason = why;
  if (next.version > 1) next.changeReport = configDiff(cat(), baseOf(view, next), next);
  else delete next.changeReport;
  Object.assign(next, {
    publishedAt: at,
    publishedBy: ctx.person.id,
    publishedByName: ctx.person.name,
    publishedByEmail: ctx.person.email || null,
  });
  stampModified(view, next, ctx, at);
  view.templates[view.templates.indexOf(t)] = next;
  // registerCodes: коды выпущенной версии закрепляются за позициями семейства.
  view.codeLedger[next.family] ||= {};
  for (const p of next.positions || []) view.codeLedger[next.family][p.code] = p.positionId;
  const updatedIds = [];
  for (const row of view.apartments) {
    // Версия выпуска всегда max+1 по семейству (newVersion), сравнение версий 8.12 не делает.
    if (!autoUpdatable(view, row, next)) continue;
    assignUnstarted(row, next);
    updatedIds.push(row.id);
  }
  audit(view, ctx, PUBLISH_TEXTS.audit(next.name, next.version, why, updatedIds.length));
  return {
    templateId: next.id,
    version: next.version,
    updatedIds,
    message: PUBLISH_TEXTS.published(updatedIds.length),
  };
}

/** Поля содержимого, которые отчёт берёт из живого черновика (configDiff). */
const REPORT_DRAFT_KEYS = Object.freeze([
  'name',
  'description',
  'rooms',
  'positions',
  'scenarios',
  'engineerChecks',
  'offlineChecks',
  'extra',
  'pins',
  'image',
  'notes',
]);
const REPORT_ARRAY_KEYS = new Set([
  'rooms',
  'positions',
  'scenarios',
  'engineerChecks',
  'offlineChecks',
  'pins',
]);

function liveDraftForReport(t, draft) {
  if (!draft || typeof draft !== 'object' || (draft.id !== undefined && draft.id !== t.id)) {
    throw fail('VALIDATION', 'DRAFT_MISMATCH', 'Черновик не соответствует версии');
  }
  const v = { ...t };
  for (const key of REPORT_DRAFT_KEYS) {
    if (!(key in draft)) continue;
    if (REPORT_ARRAY_KEYS.has(key) && !Array.isArray(draft[key])) {
      throw fail('VALIDATION', 'DRAFT_MISMATCH', 'Черновик не соответствует версии');
    }
    v[key] = structuredClone(draft[key]);
  }
  return v;
}

/** proto `showVersionReport`: доступен читающим шаблоны, только для версий ≥ 2. */
export function templateVersionReport(view, person, input) {
  resolveTemplatesScope(view, person, input?.objectId);
  const t = findVersion(view, input.objectId, input.templateId);
  if (t.version < 2) throw fail('NOT_FOUND', 'REPORT_NOT_AVAILABLE', 'Отчёт доступен с версии 2');
  // proto: v = tid===id && draft && !t.published ? draft : t. Живой несохранённый черновик
  // сравнивается без сохранения; служебные поля версии – только из сохранённого состояния.
  const v = !t.published && input.draft ? liveDraftForReport(t, input.draft) : t;
  const diff = t.published
    ? t.changeReport || configDiff(cat(), t.baseSnapshot || null, t)
    : configDiff(cat(), baseOf(view, v), v);
  return {
    title: PUBLISH_TEXTS.reportTitle(t.name, t.version),
    heading: REPORT_TEXTS.title,
    columns: REPORT_TEXTS.columns,
    rows: reportRows(diff),
    empty: REPORT_TEXTS.empty,
    reason: REPORT_TEXTS.reasonPrefix + (t.reason || REPORT_TEXTS.reasonPending),
  };
}
