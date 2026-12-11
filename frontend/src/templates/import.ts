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
import type {
  EngineerCheck,
  Person,
  Position,
  PositionChannel,
  Row,
  SettingValue,
  StoredScenario,
  Template,
} from '../types/domain.ts';
import type { Catalog } from '../template_editor/catalog.ts';
import type { TemplatesCommandContext, TemplatesState } from './read-model.ts';
import { catalogV812, model, positionTypeForModel } from '../template_editor/catalog.ts';
import { ensureChannels } from '../template_editor/compatibility.ts';
import { structureIssues } from '../template_editor/demo-handlers.ts';
import { PIN_NOTE_MAX } from '../template_editor/layout.ts';
import { validateTemplate } from '../template_editor/validate.ts';
import { nextDraftId } from '../template_editor/draft-model.ts';
import { scenarioModel, templateEditorScenarioHooks } from '../scenarios/v8_12.ts';
import { stages, delivery } from '../domain.ts';
import { configuration } from '../template-versions.ts';
import { audit, NAME_MAX_LENGTH, registerCodes, stampCreated } from './commands.ts';
import {
  APPLIED_TEXTS,
  IMPORT_FORMAT,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_FILES,
  IMPORT_TEXTS,
} from './import-texts.ts';
import {
  appliedApartments,
  resolveTemplatesScope,
  resolveTemplatesWriteScope,
  TemplatesError,
} from './read-model.ts';

export {
  APPLIED_TEXTS,
  IMPORT_FORMAT,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_FILES,
  IMPORT_TEXTS,
} from './import-texts.ts';
const FILE_NAME_MAX = 255;
const NAME_SUFFIX = ' • импорт';

type Loose = Record<string, unknown>;

const fail = (code: string, reason: string, message: string, details?: unknown) =>
  new TemplatesError(code, reason, message, details);
const copy = <T>(value: T): T => structuredClone(value);
const isObject = (value: unknown): value is Loose =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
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
const pick = (source: Loose, keys: string[]): Loose =>
  Object.fromEntries(
    keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]),
  );

let defaultCatalog: Catalog | null = null;
const catalogOf = (cat: Catalog | null) => cat || (defaultCatalog ||= catalogV812());

function importError(message: string) {
  return Object.assign(new Error(message), { importError: true });
}

/**
 * proto `normalizeTemplate` по белому списку полей. Возвращает содержимое черновика без
 * серверных полей (id/family/obj/published) и без атрибуции.
 * raw — разобранный JSON файла: поля читаются как есть, с приведением String/Number прототипа.
 */
export function normalizeImportedTemplate(input: unknown, cat: Catalog | null = null) {
  const c = catalogOf(cat);
  const raw = input as Loose;
  if (
    !isObject(raw) ||
    typeof raw.name !== 'string' ||
    !Array.isArray(raw.positions) ||
    !Array.isArray(raw.rooms) ||
    !Array.isArray(raw.scenarios)
  )
    throw importError(IMPORT_TEXTS.noFields);
  const rawPositions = raw.positions as Array<Loose | null | undefined>;
  const rawRooms = raw.rooms as Array<string | Loose | null | undefined>;
  const rawScenarios = raw.scenarios as unknown[];
  if (rawPositions.length > 300 || rawRooms.length > 100 || rawScenarios.length > 300)
    throw importError(IMPORT_TEXTS.tooLarge);
  // Черновик без серверных полей (id/family/obj): проверки ниже их не читают.
  const t = { name: raw.name.slice(0, NAME_MAX_LENGTH) } as Template;
  t.version =
    Number.isInteger(raw.version) && (raw.version as number) > 0 ? (raw.version as number) : 1;
  t.rooms = rawRooms.map((r) =>
    typeof r === 'string' ? { id: r, name: r } : { id: String(r?.id), name: String(r?.name) },
  );
  // «Без комнаты» – всегда первая (редактор и проверка структуры ждут r0 в начале списка).
  t.rooms = [{ id: 'r0', name: 'Без комнаты' }, ...t.rooms.filter((r) => r.id !== 'r0')];
  t.positions = rawPositions.map((p) => {
    const code = String(p?.code);
    const m = model(c, p?.model as string | undefined);
    if (!m) throw importError(IMPORT_TEXTS.unknownModel(code));
    // m найдена по p.model: p — объект.
    const source = p as Loose;
    const type = positionTypeForModel(m);
    if (source.type !== type) throw importError(IMPORT_TEXTS.typeMismatch(code));
    const params = m.params || [];
    const rawParams = source.params as Loose | null | undefined;
    const rawApply = source.apply as Loose | null | undefined;
    const position: Position = {
      ...(Array.isArray(source.channels)
        ? {
            channels: (source.channels as unknown[]).map((x) =>
              isObject(x)
                ? pick(copy(x), ['id', 'index', 'name', 'room', 'settings', 'apply'])
                : {},
            ) as PositionChannel[],
          }
        : {}),
      type,
      code,
      name: m.cat === 'head' ? m.name : String(source.name || c.positionTypes[type]?.name || ''),
      room: String(source.room || 'r0'),
      model: m.id,
      parent: m.cat === 'head' ? '' : String(source.parent || ''),
      params: Object.fromEntries(
        params.map((q) => [q.key, (rawParams?.[q.key] as SettingValue | undefined) ?? q.value]),
      ),
      apply: Object.fromEntries(params.filter((q) => rawApply?.[q.key]).map((q) => [q.key, true])),
    };
    return ensureChannels(c, position);
  });
  const scenarios: StoredScenario[] = [];
  t.scenarios = scenarios;
  for (const sc of rawScenarios) {
    const item = pick(
      scenarioModel.normalizeScenarioData(isObject(sc) ? sc : {}, t) as unknown as Loose,
      SCENARIO_KEYS,
    );
    if (!item.id) item.id = nextDraftId(t, 'sc');
    scenarios.push(item as unknown as StoredScenario);
  }
  t.pins = Array.isArray(raw.pins)
    ? (raw.pins as Array<Loose | null | undefined>)
        .filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))
        .map((pin) => {
          // Отфильтрованы ярлыки с конечными x/y: p — объект.
          const p = pin as Loose & { x: number; y: number };
          return {
            code: String(p.code),
            x: Math.max(3, Math.min(97, p.x)),
            y: Math.max(3, Math.min(97, p.y)),
            ...(typeof p.note === 'string' && p.note.trim()
              ? { note: p.note.replace(/\r\n?/g, '\n').trim().slice(0, PIN_NOTE_MAX) }
              : {}),
          };
        })
    : [];
  for (const key of ['description', 'notes'])
    if (typeof raw[key] === 'string') t[key] = raw[key].slice(0, 2000);
  if (['S', 'L'].includes(raw.pinSize as string)) t.pinSize = raw.pinSize as string;
  t.extra = Array.isArray(raw.extra) ? raw.extra.map(String) : [];
  if (raw.offlineChecks !== undefined && !Array.isArray(raw.offlineChecks))
    throw importError(IMPORT_TEXTS.offlineNotList);
  const offlineChecks = ((raw.offlineChecks as unknown[] | undefined) || [])
    .map(String)
    .map((x) => x.trim())
    .filter(Boolean);
  t.offlineChecks = offlineChecks;
  if (offlineChecks.length > 100 || offlineChecks.some((x) => x.length > 2000))
    throw importError(IMPORT_TEXTS.offlineTooLarge);
  if (raw.engineerChecks !== undefined) {
    // Форму проверок (список объектов) проверяет validateTemplate ниже.
    t.engineerChecks = (
      Array.isArray(raw.engineerChecks)
        ? raw.engineerChecks.map((x) =>
            isObject(x) ? pick(x, ['id', 'title', 'text', 'mode']) : x,
          )
        : raw.engineerChecks
    ) as EngineerCheck[];
  }
  // Значение проверяется регулярным выражением ниже (только data:image/... строка).
  t.image = (raw.image || '') as string;
  if (t.image && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(t.image))
    throw importError(IMPORT_TEXTS.badImage);
  const codeSeq: Record<string, number> = Object.fromEntries(
    Object.entries(isObject(raw.codeSeq) ? raw.codeSeq : {}).filter(
      ([k, v]) =>
        /^[A-Za-z]+$/.test(k) &&
        Number.isInteger(v) &&
        (v as number) >= 0 &&
        (v as number) < 100000,
    ),
  ) as Record<string, number>;
  t.codeSeq = codeSeq;
  for (const p of t.positions) {
    const pre = p.code.match(/^[A-Za-z]+/)?.[0];
    if (pre) codeSeq[pre] = Math.max(codeSeq[pre] || 0, +p.code.slice(pre.length) || 0);
  }
  const errors = validateTemplate(c, t, {
    scenarioErrors: templateEditorScenarioHooks.scenarioErrors,
  });
  // Черновик должен сохраняться редактором: те же структурные ограничения, что у saveTemplateDraft.
  errors.push(...Object.values(structureIssues(c, t)));
  if (errors.length) throw importError([...new Set(errors)].join('; '));
  return t;
}

/** Файл импорта от клиента: имя, размер и текст (поля проверяются сервером). */
export interface TemplateImportFile {
  name?: unknown;
  size?: unknown;
  text?: unknown;
}

const byteLength = (text: string) => new TextEncoder().encode(text).length;

function readFiles(input: unknown) {
  if (!Array.isArray(input) || !input.length)
    throw fail('VALIDATION', 'IMPORT_FILES_REQUIRED', IMPORT_TEXTS.noFiles, { field: 'files' });
  const files = input as Array<TemplateImportFile | null | undefined>;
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
      // Выше проверено: text — строка.
      const text = file!.text as string;
      if (byteLength(text) > IMPORT_MAX_BYTES) throw importError(IMPORT_TEXTS.tooBig);
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        throw importError(IMPORT_TEXTS.badJson);
      }
      if (!isObject(data) || data.format !== IMPORT_FORMAT)
        throw importError(IMPORT_TEXTS.badFormat);
      return { index, file: name, template: normalizeImportedTemplate(data.template), error: '' };
    } catch (caught) {
      const error = caught as (Error & { importError?: boolean }) | null;
      if (!error?.importError) throw error;
      return { index, file: name, template: null, error: error.message };
    }
  });
}

/** Итог чтения файлов (proto `showImportReview`). Состояние не меняется. */
export function previewTemplateImport(
  view: TemplatesState,
  { person }: { person: Person | null },
  { objectId, files }: { objectId: string; files?: unknown },
) {
  resolveTemplatesWriteScope(view, person, objectId);
  const items = readFiles(files).map(({ index, file, template: parsed, error }) => {
    // Без ошибки чтения файл разобран: template задан, scenarios — список.
    const template = parsed as Template & { scenarios: StoredScenario[] };
    return error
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
        };
  });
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
export function commitTemplateImport(
  view: TemplatesState,
  ctx: TemplatesCommandContext,
  { objectId, files, selected }: { objectId: string; files?: unknown; selected?: unknown },
) {
  resolveTemplatesWriteScope(view, ctx.person, objectId);
  const items = readFiles(files);
  const indexes = new Set(
    ((Array.isArray(selected) ? selected : []) as unknown[]).filter((i) => Number.isInteger(i)),
  );
  const chosen = items.filter((item) => indexes.has(item.index));
  if (chosen.some((item) => item.error))
    throw fail('CONFLICT', 'IMPORT_FILE_INVALID', IMPORT_TEXTS.sourceChanged);
  if (!chosen.length)
    throw fail('VALIDATION', 'IMPORT_NOTHING_SELECTED', IMPORT_TEXTS.selectRequired, {
      field: 'selected',
    });
  const created: Array<{ templateId: string; name: string; file: string }> = [];
  for (const item of chosen) {
    const id = ctx.nextTemplateId();
    // item без ошибки: template разобран.
    const { version: sourceVersion, ...content } = item.template!;
    const t: Template = {
      ...content,
      id,
      family: id,
      obj: objectId,
      sourceVersion,
      version: 1,
      published: false,
    };
    // name задан normalizeImportedTemplate (строка).
    const stem =
      (t.name as string).slice(0, NAME_MAX_LENGTH - NAME_SUFFIX.length - 3) + NAME_SUFFIX;
    let n = 1;
    t.name = stem;
    while (view.templates.some((v) => v.obj === objectId && v.name === t.name))
      t.name = stem + ' ' + ++n;
    for (const p of t.positions) p.positionId = `${id}:${p.code}`;
    registerCodes(view, t);
    stampCreated(view, t, ctx);
    view.templates.push(t);
    created.push({ templateId: id, name: t.name as string, file: item.file });
  }
  audit(view, ctx, IMPORT_TEXTS.audit(created.length));
  return { created, message: IMPORT_TEXTS.done(created.length) };
}

/** proto `stageKey` (тот же расчёт, что kitKey реестра). */
function kitKey(row: Row, templates: Template[]) {
  if (!configuration(row, templates)) return 'design';
  if (row.resident || row.shipped || row.sealed || row.rework) return 'packed';
  if (row.paused) return 'pause';
  return row.started ? 'assembly' : 'ready';
}

/** Тот же доступ на чтение и та же выборка, что у числа в строке версии. */
export function templateAppliedApartments(
  view: TemplatesState,
  person: Person | null,
  { objectId, templateId }: { objectId: string; templateId: string },
) {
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
