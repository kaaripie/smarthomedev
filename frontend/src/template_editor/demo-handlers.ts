/**
 * Эмулятор сервера ЛК для области «Редактор шаблона» (демо-режим).
 * Подключается ядром эмулятора: handlers[operationId]({ actorId, params, query, body }).
 * Экраны этот модуль не импортируют. Права и правила вычисляются здесь, клиент их не достраивает.
 * Состояние — в форме S прототипа (templates, people, objects, apartments, codeLedger, counter, audit).
 */
import type { Catalog } from './catalog.ts';
import type { CabinetState, Person, Row, Template } from '../types/domain.ts';
import type { RevisionCounts } from './layout.ts';
import { catalogV812, model, positionTypeForModel } from './catalog.ts';
import { nextCode, physicalChannels } from './compatibility.ts';
import { normalizeDraft, stripEmptyPinNotes, templateContentKey } from './draft-model.ts';
import { TEMPLATE_EDITOR_REASONS as R } from './contract.ts';
import { hasVersionDecisions } from '../templates/read-model.ts';
import { archivedFamily } from '../templates/archive-state.ts';
import {
  TemplateEditorError,
  resolveScope,
  accessLevel,
  isEngineer,
  attribution,
  latestPublishedVersion,
} from './access.ts';
import {
  LAYOUT_TEXT,
  PIN_NOTE_MAX,
  copyLayout,
  layoutDiffList,
  nonLayout,
  planImageIssue,
  sameLayout,
  vlab,
} from './layout.ts';

export const HTTP_STATUS = Object.freeze({
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  VALIDATION: 422,
});

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));
const fail = (code: string, reason: string, details?: unknown): never => {
  throw new TemplateEditorError(
    code,
    reason,
    (R as Readonly<Record<string, string>>)[reason] || reason,
    details,
  );
};
const SERVER_FIELDS = ['id', 'family', 'obj', 'version', 'published', 'basePublishedId'];
const ATTRIBUTION = /^(created|updated|published)(At|By|ByName|ByEmail)$/;

/** Адрес шаблона в запросе эмулятора (params пути). */
export interface TemplateEditorScopeParams {
  objectId?: string;
  templateId?: string;
}

/** Тело команд редактора (поля проверяются обработчиками). */
export interface TemplateEditorHandlerBody {
  typeKey?: string;
  template?: Template;
  expectedRevision?: number;
  reason?: unknown;
}

/** Запрос к обработчику эмулятора: handlers[operationId]({ actorId, params, body }). */
export interface TemplateEditorHandlerRequest {
  actorId: string;
  params?: TemplateEditorScopeParams;
  query?: Record<string, unknown>;
  body?: TemplateEditorHandlerBody;
}

type RevisionOf = (state: CabinetState, id: string) => number;

function scope(state: CabinetState, actorId: string, params: TemplateEditorScopeParams) {
  // objectId без значения отклоняет resolveScope (как в прототипе).
  const objectId = params.objectId as string;
  const { person } = resolveScope(state, actorId, objectId);
  const index = state.templates.findIndex(
    (t) => t.id === params.templateId && t.obj === params.objectId,
  );
  if (index < 0) fail('NOT_FOUND', 'TEMPLATE_NOT_FOUND');
  const t = state.templates[index];
  const key = t.published ? 'template_published' : 'template_draft';
  if (accessLevel(person, objectId, key) < 1) fail('FORBIDDEN', 'TEMPLATE_READ_DENIED');
  const canEdit = !t.published && accessLevel(person, objectId, 'template_draft') >= 2;
  return { person, t, index, canEdit };
}

type Scope = ReturnType<typeof scope>;

function requireEdit(ctx: Scope) {
  if (ctx.t.published) fail('CONFLICT', 'TEMPLATE_PUBLISHED');
  if (!ctx.canEdit) fail('FORBIDDEN', 'TEMPLATE_EDIT_DENIED');
}

// Версия записи для защиты от конкурентной записи (в прототипе не было).
// 'template' — счётчик на версию шаблона (автономные тесты);
// 'global' — общий state.revision эмулятора ЛК, как у прочих команд applicationApi.
const REVISIONS: Record<
  string,
  { of: RevisionOf; bump: (state: CabinetState, id: string) => void }
> = {
  template: {
    of: (state: CabinetState, id: string) => state.templateRevisions?.[id] || 0,
    bump(state: CabinetState, id: string) {
      state.templateRevisions ||= {};
      state.templateRevisions[id] = (state.templateRevisions[id] || 0) + 1;
    },
  },
  global: {
    of: (state: CabinetState) => state.revision || 0,
    bump(state: CabinetState) {
      if (!Number.isSafeInteger((state.revision || 0) + 1))
        throw new TemplateEditorError(
          'VALIDATION',
          'REVISION_EXHAUSTED',
          'Исчерпан счётчик ревизий',
        );
      state.revision = (state.revision || 0) + 1;
    },
  },
};

function view(state: CabinetState, ctx: Scope, cat: Catalog, revisionOf: RevisionOf) {
  const { t, person } = ctx;
  const engineer = isEngineer(person, t.obj);
  return {
    template: normalizeDraft(cat, t),
    object: (({ id, name }) => ({ id, name }))(
      (state.objects || []).find((o) => o.id === t.obj) || { id: t.obj, name: '' },
    ),
    mode: ctx.canEdit ? 'edit' : 'view',
    capabilities: {
      edit: ctx.canEdit,
      // Как в прототипе: кнопка у любого черновика; занятость проверяет DELETE (VERSION_IN_USE).
      deleteDraft: ctx.canEdit && !t.published,
      publish: ctx.canEdit,
      versionReport: t.version > 1,
      layoutRevision:
        Boolean(t.published) &&
        engineer &&
        latestPublishedVersion(state, t.family, t.obj)?.id === t.id,
      newVersion:
        Boolean(t.published) &&
        !archivedFamily(state, t) &&
        accessLevel(person, t.obj, 'template_manage') >= 2,
      // proto: matrixWrite('template_assign') && hasVersionDecisions(t) (только «Только чтение»).
      versionDecisions:
        !ctx.canEdit &&
        accessLevel(person, t.obj, 'template_assign') >= 2 &&
        hasVersionDecisions({ ...state, apartments: state.apartments || [] }, t),
      // «Назначить квартирам»: цель назначения реестра – последняя опубликованная версия
      // неархивного семейства; право – template_assign (как assign kind 'template').
      assignApartments:
        !ctx.canEdit &&
        Boolean(t.published) &&
        latestPublishedVersion(state, t.family, t.obj)?.id === t.id &&
        !archivedFamily(state, t) &&
        accessLevel(person, t.obj, 'template_assign') >= 2,
    },
    attribution: attribution(state, t),
    revision: revisionOf(state, t.id),
    idSeed: state.counter || 0,
    catalogVersion: cat.version,
  };
}

function familyCodes(state: CabinetState, t: Template) {
  return {
    ledgerCodes: Object.keys(state.codeLedger?.[t.family] || {}),
    versionCodes: state.templates
      .filter((v) => v.family === t.family)
      .flatMap((v) => (v.positions || []).map((p) => p.code)),
  };
}

/** Структурная проверка тела сохранения (не бизнес-валидация). → поле → сообщение */
export function structureIssues(cat: Catalog, t: Template) {
  const fields: Record<string, string> = {};
  const rooms = Array.isArray(t.rooms) ? t.rooms : null;
  const positions = Array.isArray(t.positions) ? t.positions : null;
  if (!rooms || rooms.length > 100) fields.rooms = 'Не более 100 комнат';
  else if (rooms[0]?.id !== 'r0') fields.rooms = 'Нет комнаты «Без комнаты»';
  else if (new Set(rooms.map((r) => r.id)).size !== rooms.length)
    fields.rooms = 'Повторяются ID комнат';
  if (!positions || positions.length > 300) fields.positions = 'Не более 300 позиций';
  if (typeof t.name !== 'string' || t.name.length > 160) fields.name = 'Название до 160 символов';
  Object.assign(fields, layoutStructureIssues(t));
  if (fields.rooms || fields.positions) return fields;
  // Без ошибок rooms/positions оба массива заданы.
  const roomIds = new Set(rooms!.map((r) => r.id));
  const codes = new Set<string>();
  positions!.forEach((p, i) => {
    const at = `positions[${i}]`;
    const m = model(cat, p?.model);
    if (!/^[A-Za-z]+\d+$/.test(p?.code || '') || codes.has(p.code))
      fields[at + '.code'] = 'Некорректный / повторный код позиции';
    codes.add(p?.code);
    if (!m || positionTypeForModel(m) !== p.type)
      fields[at + '.model'] = 'Модель не соответствует типу позиции: ' + p?.code;
    if (!roomIds.has(p?.room as string)) fields[at + '.room'] = 'Неизвестная комната: ' + p?.code;
    if (m && physicalChannels(cat, p) > 1) {
      const ch = p.channels || [];
      if (ch.length !== m.channels || ch.some((c) => !roomIds.has(c.room as string)))
        fields[at + '.channels'] = 'Каналы не соответствуют модели: ' + p.code;
    }
  });
  Object.assign(fields, groupStructureIssues(t, roomIds));
  return fields;
}

/**
 * Форма групп устройств (template.groups): список до 100 записей { id, name ≤ 80, room, type,
 * members[] строк }. Правила групп (тип, ≥ 2 каналов, комнаты) – в validateTemplate при публикации.
 */
export function groupStructureIssues(t: Template, roomIds: Set<string>) {
  const fields: Record<string, string> = {};
  if (t.groups === undefined) return fields;
  if (!Array.isArray(t.groups) || t.groups.length > 100) {
    fields.groups = 'Некорректный список групп';
    return fields;
  }
  const ids = new Set<string>();
  t.groups.forEach((g, i) => {
    const ok =
      g &&
      typeof g === 'object' &&
      typeof g.id === 'string' &&
      /^[A-Za-z0-9_-]{1,40}$/.test(g.id) &&
      !ids.has(g.id) &&
      typeof g.name === 'string' &&
      g.name.length <= 80 &&
      typeof g.type === 'string' &&
      roomIds.has(g.room) &&
      Array.isArray(g.members) &&
      g.members.length <= 300 &&
      g.members.every((m) => typeof m === 'string' && m.length <= 40);
    if (!ok) fields[`groups[${i}]`] = 'Некорректная группа устройств';
    ids.add(g?.id);
  });
  return fields;
}

/** Структура слоя размещения: ярлыки, размер, план. */
export function layoutStructureIssues(t: Template) {
  const fields: Record<string, string> = {};
  const pins = t.pins === undefined ? [] : t.pins;
  if (!Array.isArray(pins) || pins.length > 500) fields.pins = 'Некорректный список ярлыков';
  else
    pins.forEach((pin, i) => {
      const ok =
        pin &&
        typeof pin.code === 'string' &&
        pin.code &&
        pin.code.length <= 80 &&
        Number.isFinite(pin.x) &&
        Number.isFinite(pin.y) &&
        pin.x >= 0 &&
        pin.x <= 100 &&
        pin.y >= 0 &&
        pin.y <= 100;
      if (!ok) fields[`pins[${i}]`] = 'Некорректный ярлык';
      else if (
        pin.note !== undefined &&
        (typeof pin.note !== 'string' || pin.note.length > PIN_NOTE_MAX)
      )
        fields[`pins[${i}].note`] =
          'Некорректный комментарий к ярлыку ' + pin.code + ' (до ' + PIN_NOTE_MAX + ' символов)';
    });
  if (t.pinSize !== undefined && !['S', 'L'].includes(t.pinSize as string))
    fields.pinSize = 'Размер ярлыков: S, M или L';
  const img = planImageIssue(t.image);
  if (img) fields.image = img;
  return fields;
}

/** Квартиры версии без жильцов (как в publishLayoutRevision прототипа). */
const revisionRows = (state: CabinetState, t: Template) =>
  (state.apartments || []).filter((a) => a.obj === t.obj && a.tpl === t.id && !a.resident);
const hasKitDocument = (a: Row) =>
  Boolean(a.packing?.artifacts?.document || a.workflow?.packArtifacts?.document);

/** Параметры эмулятора редактора; revisions: 'template' | 'global'. */
export interface TemplateEditorDemoOptions {
  getState: () => CabinetState;
  setState?: (s: CabinetState) => void;
  now?: () => string;
  catalog?: Catalog;
  revisions?: string;
}

export function createTemplateEditorDemoHandlers({
  getState,
  setState = () => {},
  now = () => new Date().toISOString(),
  catalog = catalogV812(),
  revisions = 'template',
}: TemplateEditorDemoOptions) {
  const cat = catalog;
  const rev = REVISIONS[revisions];
  if (!rev) throw new TypeError('revisions: template | global');
  return Object.freeze({
    getTemplateEditor({ actorId, params = {} }: TemplateEditorHandlerRequest) {
      const state = getState();
      return clone(view(state, scope(state, actorId, params), cat, rev.of));
    },

    reserveTemplatePositionCode({ actorId, params = {}, body = {} }: TemplateEditorHandlerRequest) {
      const state = getState();
      const ctx = scope(state, actorId, params);
      requireEdit(ctx);
      const typeKey = body.typeKey as string;
      const kind = cat.positionTypes[typeKey];
      if (!kind)
        fail('VALIDATION', 'UNKNOWN_POSITION_TYPE', {
          fields: { typeKey: R.UNKNOWN_POSITION_TYPE },
        });
      if (kind.empty)
        fail('VALIDATION', 'TYPE_HAS_NO_MODELS', { fields: { typeKey: R.TYPE_HAS_NO_MODELS } });
      const code = nextCode(cat, ctx.t, typeKey, familyCodes(state, ctx.t));
      state.counter = (state.counter || 0) + 1;
      const positionId = 'position' + state.counter;
      state.codeLedger ||= {};
      state.codeLedger[ctx.t.family] ||= {};
      state.codeLedger[ctx.t.family][code] = positionId;
      // Резерв не требует expectedRevision (только дописывает реестр), но двигает ревизию:
      // клиент, у которого revision был ровно на 1 меньше, принимает новое значение.
      if (revisions === 'global') rev.bump(state, ctx.t.id);
      setState(state);
      return { code, positionId, revision: rev.of(state, ctx.t.id) };
    },

    /** Предпросмотр редакции размещения: перечень изменений и затронутые комплекты. */
    previewLayoutRevision({ actorId, params = {}, body = {} }: TemplateEditorHandlerRequest) {
      const state = getState();
      const ctx = layoutScope(state, actorId, params);
      const draft = layoutDraft(cat, ctx.t, body.template);
      const list = layoutDiffList(ctx.t, draft);
      if (!list.length) fail('VALIDATION', 'LAYOUT_NO_CHANGES');
      const rows = revisionRows(state, ctx.t);
      const upd = rows.filter((a) => !a.sealed && !a.shipped);
      return {
        label: 'v' + ctx.t.version + '.' + ((ctx.t.rev || 0) + 1),
        summary: list,
        counts: {
          updated: upd.length,
          ready: rows.filter((a) => a.sealed && !a.shipped).length,
          shipped: rows.filter((a) => a.shipped).length,
        },
        documentWarning: upd.some(hasKitDocument),
        revision: rev.of(state, ctx.t.id),
      };
    },

    /** Публикация редакции размещения vN.M (commitLayoutRevision + applyLayoutRevision). */
    publishLayoutRevision({ actorId, params = {}, body = {} }: TemplateEditorHandlerRequest) {
      const state = getState();
      const ctx = layoutScope(state, actorId, params);
      if (body.expectedRevision !== rev.of(state, ctx.t.id)) fail('CONFLICT', 'STALE_REVISION');
      const why = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (!why)
        fail('VALIDATION', 'LAYOUT_REASON_REQUIRED', {
          fields: { reason: R.LAYOUT_REASON_REQUIRED },
        });
      if (why.length > 300)
        fail('VALIDATION', 'LAYOUT_REASON_TOO_LONG', {
          fields: { reason: R.LAYOUT_REASON_TOO_LONG },
        });
      const draft = layoutDraft(cat, ctx.t, body.template, true);
      const list = layoutDiffList(ctx.t, draft);
      if (!list.length) fail('VALIDATION', 'LAYOUT_NO_CHANGES');
      const at = now();
      const t = clone(ctx.t);
      const before = clone(ctx.t);
      const n = (t.rev || 0) + 1;
      t.revision = {
        rev: n,
        at,
        by: ctx.person.id,
        byName: ctx.person.name,
        reason: why,
        summary: list,
      };
      t.rev = n;
      t.layoutAt = at;
      copyLayout({ ...draft, rev: n, layoutAt: at }, t);
      Object.assign(t, {
        updatedAt: at,
        updatedBy: ctx.person.id,
        updatedByName: ctx.person.name,
        updatedByEmail: ctx.person.email,
      });
      state.templates[ctx.index] = t;
      const res = applyLayoutRevision(state, t, before, list, why, at, ctx.person);
      state.audit ||= [];
      state.audit.unshift({
        who: ctx.person.name,
        time: at,
        text: LAYOUT_TEXT.revAudit(t, list, why, res),
      });
      rev.bump(state, t.id);
      setState(state);
      return {
        ...clone(view(state, { ...ctx, t }, cat, rev.of)),
        result: res,
        message: LAYOUT_TEXT.revPublished(vlab(t), res),
      };
    },

    saveTemplateDraft({ actorId, params = {}, body = {} }: TemplateEditorHandlerRequest) {
      const state = getState();
      const ctx = scope(state, actorId, params);
      requireEdit(ctx);
      if (body.expectedRevision !== rev.of(state, ctx.t.id)) fail('CONFLICT', 'STALE_REVISION');
      // Форма тела проверяется ниже (объект, затем structureIssues).
      const incoming = body.template as Template;
      if (!incoming || typeof incoming !== 'object')
        fail('VALIDATION', 'TEMPLATE_STRUCTURE', { fields: { template: R.TEMPLATE_STRUCTURE } });
      const fields = structureIssues(cat, incoming);
      if (Object.keys(fields).length) fail('VALIDATION', 'TEMPLATE_STRUCTURE', { fields });
      const ledger = state.codeLedger?.[ctx.t.family] || {};
      for (const p of incoming.positions) {
        if (!(p.code in ledger)) fail('CONFLICT', 'CODE_NOT_RESERVED', { code: p.code });
        if (ledger[p.code] !== p.positionId) fail('CONFLICT', 'CODE_CHANGED', { code: p.code });
      }
      const next = stripEmptyPinNotes(incoming);
      for (const key of Object.keys(next)) if (ATTRIBUTION.test(key)) delete next[key];
      for (const key of Object.keys(ctx.t)) if (ATTRIBUTION.test(key)) next[key] = ctx.t[key];
      for (const key of SERVER_FIELDS) {
        if (key in ctx.t) next[key] = ctx.t[key];
        else delete next[key];
      }
      const saved = normalizeDraft(cat, next);
      if (templateContentKey(saved) !== templateContentKey(normalizeDraft(cat, ctx.t))) {
        const at = now();
        Object.assign(saved, {
          updatedAt: at,
          updatedBy: ctx.person.id,
          updatedByName: ctx.person.name,
          updatedByEmail: ctx.person.email,
        });
        const famKey = `${saved.obj}:${saved.family}`;
        if (state.templateFamilies?.[famKey])
          Object.assign(state.templateFamilies[famKey], {
            updatedAt: at,
            updatedBy: ctx.person.id,
            updatedByName: ctx.person.name,
            updatedByEmail: ctx.person.email,
          });
      }
      state.templates[ctx.index] = saved;
      state.audit ||= [];
      state.audit.unshift({
        who: ctx.person.name,
        time: now(),
        text: 'Сохранён черновик ' + saved.name + ' v' + saved.version,
      });
      rev.bump(state, saved.id);
      setState(state);
      return clone(view(state, { ...ctx, t: saved }, cat, rev.of));
    },
  });
}

function layoutScope(state: CabinetState, actorId: string, params: TemplateEditorScopeParams) {
  const ctx = scope(state, actorId, params);
  const t = ctx.t;
  const ok =
    t.published &&
    isEngineer(ctx.person, t.obj) &&
    latestPublishedVersion(state, t.family, t.obj)?.id === t.id;
  if (!ok) fail('FORBIDDEN', 'LAYOUT_REVISION_DENIED');
  return ctx;
}

/** Тело редакции: шаблон целиком; менять разрешено только слой размещения. */
function layoutDraft(cat: Catalog, t: Template, incoming: Template | undefined, commit = false) {
  if (!incoming || typeof incoming !== 'object')
    fail('VALIDATION', 'TEMPLATE_STRUCTURE', { fields: { template: R.TEMPLATE_STRUCTURE } });
  // incoming проверен выше: объект (fail бросает исключение).
  const fields = layoutStructureIssues(incoming!);
  if (Object.keys(fields).length) fail('VALIDATION', 'TEMPLATE_STRUCTURE', { fields });
  const draft = stripEmptyPinNotes(incoming!) as Template & Record<string, unknown>;
  // Чужие для редакции поля сервер не сравнивает: атрибуция и серверные поля — с сервера.
  const base = clone(t) as Template & Record<string, unknown>;
  for (const key of Object.keys(draft)) if (ATTRIBUTION.test(key)) delete draft[key];
  for (const key of SERVER_FIELDS) draft[key] = base[key];
  for (const key of Object.keys(base)) if (ATTRIBUTION.test(key)) draft[key] = base[key];
  if (nonLayout(normalizeDraft(cat, draft)) !== nonLayout(normalizeDraft(cat, base)))
    fail('VALIDATION', commit ? 'LAYOUT_NOT_ONLY_SHORT' : 'LAYOUT_NOT_ONLY');
  const pinCodes = new Set([
    ...(t.positions || []).map((p) => p.code),
    ...(t.rooms || []).filter((r) => r.id !== 'r0').map((r) => r.name),
  ]);
  const seen = new Set<string>();
  for (const pin of draft.pins || []) {
    if (!pinCodes.has(pin.code) || seen.has(pin.code))
      fail('VALIDATION', 'TEMPLATE_STRUCTURE', {
        fields: { pins: 'Некорректный ярлык ' + pin.code },
      });
    seen.add(pin.code);
    if (pin.note !== undefined && !(t.positions || []).some((p) => p.code === pin.code))
      fail('VALIDATION', 'TEMPLATE_STRUCTURE', {
        fields: { pins: 'Комментарий допустим только для ярлыка устройства: ' + pin.code },
      });
  }
  return draft;
}

/**
 * applyLayoutRevision прототипа 1:1. Квартиры без снимка пропускаются (как в 8.12; в реестре
 * schema 2 снимок есть у каждой назначенной квартиры). Опечатанные и отгруженные комплекты не
 * меняются — только пометка layoutPending; остальным в snapshot копируются pins/image/pinSize/rev/
 * layoutAt — именно snapshot.rev меняет layoutKey у assembly_finish.
 * Документ квартиры не трогаем напрямую: упаковка (assembly_finish) сама сбрасывает его по
 * layoutKey = tpl|rev; здесь только считаем такие комплекты.
 */
function applyLayoutRevision(
  state: CabinetState,
  t: Template,
  before: Template,
  list: string[],
  why: string,
  at: string,
  person: Person,
) {
  const res: Required<RevisionCounts> = {
    updated: 0,
    ready: 0,
    shipped: 0,
    reset: 0,
    drafts: 0,
    behind: 0,
  };
  for (const a of state.apartments || []) {
    if (a.obj !== t.obj || a.resident || a.tpl !== t.id || !a.snapshot) continue;
    if (a.shipped || a.sealed) {
      a.layoutPending = { rev: t.rev, at, summary: list };
      if (a.shipped) res.shipped++;
      else res.ready++;
      continue;
    }
    copyLayout(t, a.snapshot);
    if (a.changeWork?.target?.id === t.id) copyLayout(t, a.changeWork.target);
    a.layoutNote = { rev: t.rev, at, by: person.name, summary: list, reason: why, seen: false };
    delete a.layoutPending;
    res.updated++;
    if (hasKitDocument(a)) res.reset++;
  }
  for (const d of state.templates) {
    if (d.family !== t.family || d.obj !== t.obj || d.published || d.version <= t.version) continue;
    if (d.baseSnapshot && sameLayout(d, d.baseSnapshot)) {
      copyLayout(t, d);
      copyLayout(t, d.baseSnapshot);
      delete d.rev;
      res.drafts++;
    } else if (!d.baseSnapshot && sameLayout(d, before)) {
      // Черновик без baseSnapshot (создан не из прототипа): сравниваем с прежним размещением.
      copyLayout(t, d);
      delete d.rev;
      res.drafts++;
    } else {
      d.layoutBehind = { rev: t.rev, summary: list };
      res.behind++;
    }
  }
  return res;
}

/** Демо-транспорт: call(operationId, request); ошибки — { code, reason, message, status, body }. */
export function createTemplateEditorDemoTransport(
  options: TemplateEditorDemoOptions & { getActorId: () => string },
) {
  const handlers: Readonly<
    Record<string, ((request: TemplateEditorHandlerRequest) => unknown) | undefined>
  > = createTemplateEditorDemoHandlers(options);
  return async function call(
    operationId: string,
    request: Omit<TemplateEditorHandlerRequest, 'actorId'> = {},
  ) {
    const handler = handlers[operationId];
    if (!handler)
      throw Object.assign(new Error('Операция не поддерживается'), {
        code: 'NOT_FOUND',
        reason: 'OPERATION_UNKNOWN',
        status: 404,
      });
    try {
      return handler({ ...request, actorId: options.getActorId() });
    } catch (error) {
      if (error instanceof TemplateEditorError)
        throw Object.assign(new Error(error.message), {
          code: error.code,
          reason: error.reason,
          status: (HTTP_STATUS as Readonly<Record<string, number>>)[error.code] || 500,
          body: error.toJSON(),
        });
      throw error;
    }
  };
}
