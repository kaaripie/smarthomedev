/**
 * Эмулятор сервера ЛК для области «Редактор шаблона» (демо-режим).
 * Подключается ядром эмулятора: handlers[operationId]({ actorId, params, query, body }).
 * Экраны этот модуль не импортируют. Права и правила вычисляются здесь, клиент их не достраивает.
 * Состояние — в форме S прототипа (templates, people, objects, apartments, codeLedger, counter, audit).
 */
import type { Catalog } from './catalog.ts';
import type { CabinetState, Person, Template } from '../types/domain.ts';
import { catalogV812, model, positionTypeForModel } from './catalog.ts';
import { nextCode, physicalChannels } from './compatibility.ts';
import { normalizeDraft, stripEmptyPinNotes, templateContentKey } from './draft-model.ts';
import { TEMPLATE_EDITOR_REASONS as R } from './contract.ts';
import { archivedFamily } from '../templates/archive-state.ts';
import {
  TemplateEditorError,
  resolveScope,
  accessLevel,
  attribution,
  latestPublishedVersion,
} from './access.ts';
import { PIN_NOTE_MAX, planImageIssue } from './layout.ts';
import { EDITOR_LOCK_TEXT, claimLock, dropLock, liveLock, lockedByOther } from './editor-lock.ts';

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
  renew?: boolean;
}

/** Запрос к обработчику эмулятора: handlers[operationId]({ actorId, params, body }). */
export interface TemplateEditorHandlerRequest {
  actorId: string;
  params?: TemplateEditorScopeParams;
  query?: Record<string, unknown>;
  body?: TemplateEditorHandlerBody;
}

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

/** Р-133: держатель блокировки другого сотрудника – запись запрещена, текст «Редактирует <ФИО>». */
function lockConflict(lock: { by: string; byName: string; since: string; expiresAt: string }) {
  throw new TemplateEditorError(
    'CONFLICT',
    'TEMPLATE_LOCKED',
    EDITOR_LOCK_TEXT.notice(lock.byName),
    { lock: { holderId: lock.by, holderName: lock.byName, since: lock.since } },
  );
}

/** Запись черновика: права, затем блокировка (берётся или продлевается). */
function requireLock(state: CabinetState, ctx: Scope, at: string) {
  requireEdit(ctx);
  const other = lockedByOther(state, ctx.t.id, ctx.person.id, at);
  if (other) lockConflict(other);
  claimLock(state, ctx.t.id, ctx.person, at);
}

/** Р-133, Р-137: чужую блокировку вручную снимает РП интегратора. */
const canReleaseLock = (person: Person) => (person.roles || []).includes('rp');

function view(state: CabinetState, ctx: Scope, cat: Catalog, at: string) {
  const { t, person } = ctx;
  const lock = t.published ? null : liveLock(state, t.id, at);
  const own = Boolean(lock && lock.by === person.id);
  const edit = ctx.canEdit && (!lock || own);
  return {
    template: normalizeDraft(cat, t),
    object: (({ id, name }) => ({ id, name }))(
      (state.objects || []).find((o) => o.id === t.obj) || { id: t.obj, name: '' },
    ),
    mode: edit ? 'edit' : 'view',
    capabilities: {
      edit,
      // Как в прототипе: кнопка у любого черновика; занятость проверяет DELETE (VERSION_IN_USE).
      deleteDraft: edit && !t.published,
      publish: edit,
      versionReport: t.version > 1,
      newVersion:
        Boolean(t.published) &&
        !archivedFamily(state, t) &&
        accessLevel(person, t.obj, 'template_manage') >= 2,
      // «Назначить квартирам»: цель назначения реестра – последняя опубликованная версия
      // неархивного семейства; право – template_assign (как assign kind 'template').
      assignApartments:
        !ctx.canEdit &&
        Boolean(t.published) &&
        latestPublishedVersion(state, t.family, t.obj)?.id === t.id &&
        !archivedFamily(state, t) &&
        accessLevel(person, t.obj, 'template_assign') >= 2,
      // Р-133: «Снять блокировку» – РП интегратора при чужой действующей блокировке.
      releaseLock: Boolean(lock && !own && canReleaseLock(person)),
    },
    // Р-133: действующая блокировка черновика («Редактирует <ФИО>»); null – свободен.
    lock: lock ? { holderId: lock.by, holderName: lock.byName, since: lock.since, own } : null,
    attribution: attribution(state, t),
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

/** Параметры эмулятора редактора; revisions: 'template' (автономно) | 'global' (state.revision ЛК). */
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
  if (!['template', 'global'].includes(revisions))
    throw new TypeError('revisions: template | global');
  // Общий счётчик записей ЛК (state.revision) двигается и командами редактора; конфликта
  // ревизий у редактора нет (Р-133) – запись защищает блокировка.
  const bump = (state: CabinetState) => {
    if (revisions === 'global') state.revision = (state.revision || 0) + 1;
  };
  return Object.freeze({
    getTemplateEditor({ actorId, params = {} }: TemplateEditorHandlerRequest) {
      const state = getState();
      return clone(view(state, scope(state, actorId, params), cat, now()));
    },

    /**
     * Р-133: открыть редактор. Инженер с правом правки берёт (или продлевает) блокировку
     * свободного черновика; при чужой блокировке – просмотр с «Редактирует <ФИО>».
     * renew (пульс открытого редактора) только продлевает свою действующую блокировку: снятую
     * администратором или истёкшую он не забирает обратно.
     */
    openTemplateEditor({ actorId, params = {}, body = {} }: TemplateEditorHandlerRequest) {
      const state = getState();
      const ctx = scope(state, actorId, params);
      const at = now();
      const held = liveLock(state, ctx.t.id, at)?.by === ctx.person.id;
      const free = !lockedByOther(state, ctx.t.id, ctx.person.id, at);
      if (ctx.canEdit && (body.renew === true ? held : free)) {
        claimLock(state, ctx.t.id, ctx.person, at);
        setState(state);
      }
      return clone(view(state, ctx, cat, at));
    },

    /**
     * Р-133: снять блокировку. Держатель – при выходе из редактора; РП интегратора – вручную
     * чужую. Остальным – FORBIDDEN; снимать нечего – ответ без изменений.
     */
    releaseTemplateEditor({ actorId, params = {} }: TemplateEditorHandlerRequest) {
      const state = getState();
      const ctx = scope(state, actorId, params);
      const at = now();
      const lock = liveLock(state, ctx.t.id, at);
      if (lock && lock.by !== ctx.person.id && !canReleaseLock(ctx.person))
        fail('FORBIDDEN', 'LOCK_RELEASE_DENIED');
      if (dropLock(state, ctx.t.id)) {
        if (lock && lock.by !== ctx.person.id) {
          state.audit ||= [];
          state.audit.unshift({
            who: ctx.person.name,
            time: at,
            text: `Снята блокировка черновика ${ctx.t.name} v${ctx.t.version} (${lock.byName})`,
          });
        }
        bump(state);
        setState(state);
      }
      return clone(view(state, ctx, cat, at));
    },

    reserveTemplatePositionCode({ actorId, params = {}, body = {} }: TemplateEditorHandlerRequest) {
      const state = getState();
      const ctx = scope(state, actorId, params);
      requireLock(state, ctx, now());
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
      bump(state);
      setState(state);
      return { code, positionId };
    },

    saveTemplateDraft({ actorId, params = {}, body = {} }: TemplateEditorHandlerRequest) {
      const state = getState();
      const ctx = scope(state, actorId, params);
      const at = now();
      requireLock(state, ctx, at);
      // Р-133: сохранение черновика проверяет только структуру (structureIssues); полная
      // проверка комплекта – в предпросмотре публикации (previewTemplatePublish).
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
      bump(state);
      setState(state);
      return clone(view(state, { ...ctx, t: saved }, cat, at));
    },
  });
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
