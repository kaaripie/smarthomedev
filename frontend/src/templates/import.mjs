/**
 * Импорт JSON-шаблонов (proto `importTemplates` → `#jsonfile.onchange` → `normalizeTemplate` →
 * `showImportReview` → `commitImport`) и список квартир версии (proto `showApplied`).
 *
 * Разбор и проверка файлов выполняются сервером ЛК: клиент передаёт имя, размер и текст файла,
 * сервер возвращает итог чтения по каждому файлу (preview) и при подтверждении разбирает те же
 * тексты заново (commit, expectedRevision). Формат – только salut-template-ui-v8.0.
 *
 * Отличия от прототипа (минимальные права и сохранность данных, см. inventory/templates.md):
 *  - из файла переносится только содержимое шаблона по белому списку полей; атрибуция
 *    (created…, updated…, published…), снимки, отчёты, ревизии и любые прочие поля файла
 *    (в т. ч. персональные) не сохраняются;
 *  - ошибка JSON.parse показывается единым русским текстом вместо сообщения движка браузера;
 *  - название «… • импорт» укорачивается до 160 символов, чтобы черновик сохранялся редактором;
 *  - коды позиций черновика сразу регистрируются в codeLedger его семейства (в 8.12 это делает
 *    ensureChangeModel при открытии редактора; сервер ЛК без этого отклоняет сохранение).
 */
import { catalogV812, model, positionTypeForModel } from '../template_editor/catalog.mjs';
import { ensureChannels } from '../template_editor/compatibility.mjs';
import { structureIssues } from '../template_editor/demo-handlers.mjs';
import { PIN_NOTE_MAX } from '../template_editor/layout.mjs';
import { validateTemplate } from '../template_editor/validate.mjs';
import { nextDraftId } from '../template_editor/draft-model.mjs';
import { scenarioModel, templateEditorScenarioHooks } from '../scenarios/v8_12.mjs';
import { stages, delivery } from '../domain.mjs';
import { configuration } from '../template-versions.mjs';
import { audit, NAME_MAX_LENGTH, registerCodes, stampCreated } from './commands.mjs';
import {
  APPLIED_TEXTS,
  IMPORT_FORMAT,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_FILES,
  IMPORT_TEXTS,
} from './import-texts.mjs';
import {
  appliedApartments,
  resolveTemplatesScope,
  resolveTemplatesWriteScope,
  TemplatesError,
} from './read-model.mjs';

export {
  APPLIED_TEXTS,
  IMPORT_FORMAT,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_FILES,
  IMPORT_TEXTS,
} from './import-texts.mjs';
const FILE_NAME_MAX = 255;
const NAME_SUFFIX = ' • импорт';

const fail = (code, reason, message, details) => new TemplatesError(code, reason, message, details);
const copy = (value) => structuredClone(value);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const SCENARIO_KEYS = [
  'id',
  'name',
  'schema',
  'logicOrder',
  'deviceLinks',
  'conditions',
  'actions',
  'voicePhrases',
  'voicePhrase',
  'events',
  'trigger',
  'action',
  'mode',
];
const pick = (source, keys) =>
  Object.fromEntries(
    keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]),
  );

let defaultCatalog = null;
const catalogOf = (cat) => cat || (defaultCatalog ||= catalogV812());

function importError(message) {
  return Object.assign(new Error(message), { importError: true });
}

/**
 * proto `normalizeTemplate` по белому списку полей. Возвращает содержимое черновика без
 * серверных полей (id/family/obj/published) и без атрибуции.
 */
export function normalizeImportedTemplate(raw, cat = null) {
  const c = catalogOf(cat);
  if (
    !isObject(raw) ||
    typeof raw.name !== 'string' ||
    !Array.isArray(raw.positions) ||
    !Array.isArray(raw.rooms) ||
    !Array.isArray(raw.scenarios)
  )
    throw importError(IMPORT_TEXTS.noFields);
  if (raw.positions.length > 300 || raw.rooms.length > 100 || raw.scenarios.length > 300)
    throw importError(IMPORT_TEXTS.tooLarge);
  const t = { name: raw.name.slice(0, NAME_MAX_LENGTH) };
  t.version = Number.isInteger(raw.version) && raw.version > 0 ? raw.version : 1;
  t.rooms = raw.rooms.map((r) =>
    typeof r === 'string' ? { id: r, name: r } : { id: String(r?.id), name: String(r?.name) },
  );
  // «Без комнаты» – всегда первая (редактор и проверка структуры ждут r0 в начале списка).
  t.rooms = [{ id: 'r0', name: 'Без комнаты' }, ...t.rooms.filter((r) => r.id !== 'r0')];
  t.positions = raw.positions.map((p) => {
    const code = String(p?.code);
    const m = model(c, p?.model);
    if (!m) throw importError(IMPORT_TEXTS.unknownModel(code));
    const type = positionTypeForModel(m);
    if (p.type !== type) throw importError(IMPORT_TEXTS.typeMismatch(code));
    const params = m.params || [];
    const position = {
      ...(Array.isArray(p.channels)
        ? {
            channels: p.channels.map((x) =>
              isObject(x)
                ? pick(copy(x), ['id', 'index', 'name', 'room', 'settings', 'apply'])
                : {},
            ),
          }
        : {}),
      type,
      code,
      name: m.cat === 'head' ? m.name : String(p.name || c.positionTypes[type]?.name || ''),
      room: String(p.room || 'r0'),
      model: m.id,
      parent: m.cat === 'head' ? '' : String(p.parent || ''),
      params: Object.fromEntries(params.map((q) => [q.key, p.params?.[q.key] ?? q.value])),
      apply: Object.fromEntries(params.filter((q) => p.apply?.[q.key]).map((q) => [q.key, true])),
    };
    return ensureChannels(c, position);
  });
  t.scenarios = [];
  for (const sc of raw.scenarios) {
    const item = pick(
      scenarioModel.normalizeScenarioData(isObject(sc) ? sc : {}, t),
      SCENARIO_KEYS,
    );
    if (!item.id) item.id = nextDraftId(t, 'sc');
    t.scenarios.push(item);
  }
  t.pins = Array.isArray(raw.pins)
    ? raw.pins
        .filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))
        .map((p) => ({
          code: String(p.code),
          x: Math.max(3, Math.min(97, p.x)),
          y: Math.max(3, Math.min(97, p.y)),
          ...(typeof p.note === 'string' && p.note.trim()
            ? { note: p.note.replace(/\r\n?/g, '\n').trim().slice(0, PIN_NOTE_MAX) }
            : {}),
        }))
    : [];
  for (const key of ['description', 'notes'])
    if (typeof raw[key] === 'string') t[key] = raw[key].slice(0, 2000);
  if (['S', 'L'].includes(raw.pinSize)) t.pinSize = raw.pinSize;
  t.extra = Array.isArray(raw.extra) ? raw.extra.map(String) : [];
  if (raw.offlineChecks !== undefined && !Array.isArray(raw.offlineChecks))
    throw importError(IMPORT_TEXTS.offlineNotList);
  t.offlineChecks = (raw.offlineChecks || [])
    .map(String)
    .map((x) => x.trim())
    .filter(Boolean);
  if (t.offlineChecks.length > 100 || t.offlineChecks.some((x) => x.length > 2000))
    throw importError(IMPORT_TEXTS.offlineTooLarge);
  if (raw.engineerChecks !== undefined) {
    t.engineerChecks = Array.isArray(raw.engineerChecks)
      ? raw.engineerChecks.map((x) => (isObject(x) ? pick(x, ['id', 'title', 'text', 'mode']) : x))
      : raw.engineerChecks;
  }
  t.image = raw.image || '';
  if (t.image && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(t.image))
    throw importError(IMPORT_TEXTS.badImage);
  t.codeSeq = Object.fromEntries(
    Object.entries(isObject(raw.codeSeq) ? raw.codeSeq : {}).filter(
      ([k, v]) => /^[A-Za-z]+$/.test(k) && Number.isInteger(v) && v >= 0 && v < 100000,
    ),
  );
  for (const p of t.positions) {
    const pre = p.code.match(/^[A-Za-z]+/)?.[0];
    if (pre) t.codeSeq[pre] = Math.max(t.codeSeq[pre] || 0, +p.code.slice(pre.length) || 0);
  }
  const errors = validateTemplate(c, t, {
    scenarioErrors: templateEditorScenarioHooks.scenarioErrors,
  });
  // Черновик должен сохраняться редактором: те же структурные ограничения, что у saveTemplateDraft.
  errors.push(...Object.values(structureIssues(c, t)));
  if (errors.length) throw importError([...new Set(errors)].join('; '));
  return t;
}

const byteLength = (text) => new TextEncoder().encode(text).length;

function readFiles(files) {
  if (!Array.isArray(files) || !files.length)
    throw fail('VALIDATION', 'IMPORT_FILES_REQUIRED', IMPORT_TEXTS.noFiles, { field: 'files' });
  if (files.length > IMPORT_MAX_FILES)
    throw fail('VALIDATION', 'IMPORT_TOO_MANY_FILES', IMPORT_TEXTS.tooManyFiles, {
      field: 'files',
    });
  return files.map((file, index) => {
    const name = String(file?.name ?? '').slice(0, FILE_NAME_MAX) || `Файл ${index + 1}`;
    try {
      const size = Number(file?.size);
      if ((Number.isFinite(size) && size > IMPORT_MAX_BYTES) || typeof file?.text !== 'string')
        throw importError(
          Number.isFinite(size) && size > IMPORT_MAX_BYTES
            ? IMPORT_TEXTS.tooBig
            : IMPORT_TEXTS.unreadable,
        );
      if (byteLength(file.text) > IMPORT_MAX_BYTES) throw importError(IMPORT_TEXTS.tooBig);
      let data;
      try {
        data = JSON.parse(file.text);
      } catch {
        throw importError(IMPORT_TEXTS.badJson);
      }
      if (!isObject(data) || data.format !== IMPORT_FORMAT)
        throw importError(IMPORT_TEXTS.badFormat);
      return { index, file: name, template: normalizeImportedTemplate(data.template), error: '' };
    } catch (error) {
      if (!error?.importError) throw error;
      return { index, file: name, template: null, error: error.message };
    }
  });
}

/** Итог чтения файлов (proto `showImportReview`). Состояние не меняется. */
export function previewTemplateImport(view, { person }, { objectId, files }) {
  resolveTemplatesWriteScope(view, person, objectId);
  const items = readFiles(files).map(({ index, file, template, error }) =>
    error
      ? { index, file, ok: false, error, badge: IMPORT_TEXTS.error }
      : {
          index,
          file,
          ok: true,
          error: '',
          badge: IMPORT_TEXTS.ready,
          name: template.name,
          sourceVersion: template.version,
          summary: IMPORT_TEXTS.source(template.name, template.version),
          counts: IMPORT_TEXTS.counts(template.positions.length, template.scenarios.length),
          devices: template.positions.length,
          scenarios: template.scenarios.length,
        },
  );
  const ok = items.filter((item) => item.ok).length;
  return {
    title: IMPORT_TEXTS.title,
    intro: IMPORT_TEXTS.intro(items.length, ok),
    notice: IMPORT_TEXTS.notice,
    submit: ok ? IMPORT_TEXTS.submit : null,
    items,
  };
}

/** proto `commitImport`: каждый выбранный корректный файл – независимый черновик v1 в объекте. */
export function commitTemplateImport(view, ctx, { objectId, files, selected }) {
  resolveTemplatesWriteScope(view, ctx.person, objectId);
  const items = readFiles(files);
  const indexes = new Set(
    (Array.isArray(selected) ? selected : []).filter((i) => Number.isInteger(i)),
  );
  const chosen = items.filter((item) => indexes.has(item.index));
  if (chosen.some((item) => item.error))
    throw fail('CONFLICT', 'IMPORT_FILE_INVALID', IMPORT_TEXTS.sourceChanged);
  if (!chosen.length)
    throw fail('VALIDATION', 'IMPORT_NOTHING_SELECTED', IMPORT_TEXTS.selectRequired, {
      field: 'selected',
    });
  const created = [];
  for (const item of chosen) {
    const id = ctx.nextTemplateId();
    const { version: sourceVersion, ...content } = item.template;
    const t = {
      ...content,
      id,
      family: id,
      obj: objectId,
      sourceVersion,
      version: 1,
      published: false,
    };
    const stem = t.name.slice(0, NAME_MAX_LENGTH - NAME_SUFFIX.length - 3) + NAME_SUFFIX;
    let n = 1;
    t.name = stem;
    while (view.templates.some((v) => v.obj === objectId && v.name === t.name))
      t.name = stem + ' ' + ++n;
    for (const p of t.positions) p.positionId = `${id}:${p.code}`;
    registerCodes(view, t);
    stampCreated(view, t, ctx);
    view.templates.push(t);
    created.push({ templateId: id, name: t.name, file: item.file });
  }
  audit(view, ctx, IMPORT_TEXTS.audit(created.length));
  return { created, message: IMPORT_TEXTS.done(created.length) };
}

/** proto `stageKey` (тот же расчёт, что kitKey реестра). */
function kitKey(row, templates) {
  if (!configuration(row, templates)) return 'design';
  if (row.resident || row.shipped || row.sealed || row.rework) return 'packed';
  if (row.paused) return 'pause';
  return row.started ? 'assembly' : 'ready';
}

/** Тот же доступ на чтение и та же выборка, что у числа в строке версии. */
export function templateAppliedApartments(view, person, { objectId, templateId }) {
  resolveTemplatesScope(view, person, objectId);
  const template = view.templates.find((item) => item.id === templateId && item.obj === objectId);
  if (!template) throw fail('NOT_FOUND', 'TEMPLATE_NOT_FOUND', 'Шаблон не найден');
  const rows = appliedApartments(view, objectId, templateId).map((a) => {
    const key = kitKey(a, view.templates);
    return {
      id: a.id,
      number: String(a.number ?? ''),
      kitKey: key,
      kitLabel: stages[key],
      delivery: a.resident ? 'resident' : a.shipped ? 'shipped' : 'none',
      deliveryLabel: delivery(a),
    };
  });
  return {
    templateId,
    title: APPLIED_TEXTS.title(template.name, template.version),
    intro: APPLIED_TEXTS.intro(rows.length),
    columns: APPLIED_TEXTS.columns,
    rows,
  };
}
