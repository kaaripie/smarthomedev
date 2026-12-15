/**
 * Изменяющие операции семейств и версий шаблонов (сервер ЛК / эмулятор).
 * Перенос последних определений proto.js: newTemplate, explicitNewVersion, commitDuplicateFamily,
 * commitRenameFamily, commitDeleteVersion, commitDeleteFamily, stampTemplateCreated,
 * stampTemplateModified, touchTemplateFamily. Тексты ошибок – дословно тосты прототипа.
 *
 * Функции мутируют переданное представление состояния (view) и возвращают результат операции.
 * ctx: { person, now: () => ISO, nextTemplateId: () => string }.
 */
import type { Template } from '../types/domain.ts';
import type { TemplatesCommandContext, TemplatesState } from './read-model.ts';
import { archivedFamily } from './archive-state.ts';
import {
  latestFamilyVersion,
  resolveTemplatesWriteScope,
  TEMPLATE_BLOCKERS,
  templateFamilyMetadata,
  TemplatesError,
  versionUse,
} from './read-model.ts';

export const NAME_MAX_LENGTH = 160;

export const TEMPLATE_COMMAND_TEXTS = Object.freeze({
  nameRequired: 'Введите название',
  duplicateNameRequired: 'Введите новое название',
  nameTooLong: 'Название не должно превышать 160 символов',
  nameTaken: 'Выберите новое название: такое имя шаблона уже используется',
  sourceChanged: 'Состав версий изменился. Откройте дублирование заново',
  notLatestPublished: (version: number) =>
    `Новую версию создают из последней опубликованной: v${version}`,
  templateInUse: 'Шаблон используется',
  versionInUse: 'Версия используется квартирой или незавершённой работой',
  duplicated: (name: string) => `Создан отдельный шаблон: ${name} · v1, черновик`,
  draftDeleted: 'Черновик удалён',
  restored: (name: string | undefined) =>
    `Шаблон «${name || ''}» возвращён из архива. Его снова можно назначать квартирам`,
  draftDeletedOpened: (version: number) =>
    `Черновик удалён. Открыта опубликованная версия v${version}`,
});

type View = TemplatesState;
type Ctx = TemplatesCommandContext;

const copy = <T>(value: T): T => structuredClone(value);
const fail = (code: string, reason: string, message: string, details?: unknown) =>
  new TemplatesError(code, reason, message, details);
// Имя версии в прототипе всегда строка (readName); иное значение бросит TypeError, как в JS.
const normalizeName = (value: unknown) =>
  (value as string).trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru-RU');

function readName(value: unknown, requiredText: string) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name) throw fail('VALIDATION', 'NAME_REQUIRED', requiredText, { field: 'name' });
  if (name.length > NAME_MAX_LENGTH) {
    throw fail('VALIDATION', 'NAME_TOO_LONG', TEMPLATE_COMMAND_TEXTS.nameTooLong, {
      field: 'name',
    });
  }
  return name;
}

function findTemplate(view: View, objectId: string, templateId: string) {
  const template = view.templates.find((item) => item.id === templateId && item.obj === objectId);
  if (!template) throw fail('NOT_FOUND', 'TEMPLATE_NOT_FOUND', 'Шаблон не найден');
  return template;
}

function familyVersions(view: View, objectId: string, familyId: string) {
  const versions = view.templates.filter(
    (item) => item.obj === objectId && item.family === familyId,
  );
  if (!versions.length) throw fail('NOT_FOUND', 'TEMPLATE_FAMILY_NOT_FOUND', 'Шаблон не найден');
  return versions;
}

/** proto `audit`: запись в начало журнала. */
export function audit(view: Pick<View, 'audit'>, ctx: Pick<Ctx, 'person' | 'now'>, text: string) {
  view.audit ||= [];
  view.audit.unshift({ who: ctx.person.name || 'Платформа', at: ctx.now(), text });
}

/** proto `touchTemplateFamily` */
function touchFamily(view: View, template: Template, ctx: Pick<Ctx, 'person'>, at: string) {
  view.templateFamilies ||= {};
  const key = `${template.obj}:${template.family}`;
  const meta = (view.templateFamilies[key] ||= { ...templateFamilyMetadata(view, template) });
  meta.updatedAt = at;
  meta.updatedBy = ctx.person.id;
  meta.updatedByName = ctx.person.name;
  meta.updatedByEmail = ctx.person.email || null;
}

/** proto `stampTemplateCreated` */
export function stampCreated(view: View, template: Template, ctx: Pick<Ctx, 'person' | 'now'>) {
  const now = ctx.now();
  for (const key of ['publishedAt', 'publishedBy', 'publishedByName', 'publishedByEmail'])
    delete template[key];
  Object.assign(template, {
    createdAt: now,
    createdBy: ctx.person.id,
    createdByName: ctx.person.name,
    createdByEmail: ctx.person.email || null,
    updatedAt: now,
    updatedBy: ctx.person.id,
    updatedByName: ctx.person.name,
    updatedByEmail: ctx.person.email || null,
  });
  touchFamily(view, template, ctx, now);
}

/** proto `stampTemplateModified` */
export function stampModified(
  view: View,
  template: Template,
  ctx: Pick<Ctx, 'person' | 'now'>,
  at = ctx.now(),
) {
  Object.assign(template, {
    updatedAt: at,
    updatedBy: ctx.person.id,
    updatedByName: ctx.person.name,
    updatedByEmail: ctx.person.email || null,
  });
  touchFamily(view, template, ctx, at);
}

/**
 * proto `registerCodes` (через ensureChangeModel при открытии редактора): коды позиций новой
 * версии закрепляются в реестре семейства, иначе сохранение черновика отклоняется (CODE_NOT_RESERVED).
 */
export function registerCodes(view: Pick<View, 'codeLedger'>, template: Template) {
  view.codeLedger ||= {};
  const ledger = (view.codeLedger[template.family] ||= {});
  // Значение реестра — positionId позиции как есть (в форме прототипа может отсутствовать).
  for (const p of template.positions || [])
    if (!ledger[p.code]) ledger[p.code] = p.positionId as string;
}

function removeTemplates(view: View, ids: string[]) {
  for (let index = view.templates.length - 1; index >= 0; index--) {
    if (ids.includes(view.templates[index].id)) view.templates.splice(index, 1);
  }
}

/** proto `newTemplate`: пустой черновик v1, отдельное семейство. Уникальность имени НЕ проверяется. */
export function createTemplate(
  view: View,
  ctx: Ctx,
  { objectId, name }: { objectId: string; name?: unknown },
) {
  resolveTemplatesWriteScope(view, ctx.person, objectId);
  const title = readName(name, TEMPLATE_COMMAND_TEXTS.nameRequired);
  const id = ctx.nextTemplateId();
  const template: Template = {
    id,
    family: id,
    obj: objectId,
    name: title,
    version: 1,
    published: false,
    rooms: [{ id: 'r0', name: 'Без комнаты' }],
    positions: [],
    codeSeq: {},
    scenarios: [],
    pins: [],
    image: '',
    extra: [],
  };
  stampCreated(view, template, ctx);
  view.templates.push(template);
  audit(view, ctx, `Создан шаблон ${template.name}`);
  return { templateId: id, familyId: id, openTemplateId: id };
}

/**
 * proto `newFamilyVersion` → `explicitNewVersion(последняя опубликованная)`.
 * Если в семействе уже есть черновик – ничего не создаётся, возвращается он (existingDraft).
 */
export function createTemplateVersion(
  view: View,
  ctx: Ctx,
  { objectId, familyId, templateId }: { objectId: string; familyId?: string; templateId?: string },
) {
  resolveTemplatesWriteScope(view, ctx.person, objectId);
  // Из редактора («Новая версия шаблона») приходит открытая версия: семейство берём по ней.
  if (familyId === undefined && templateId !== undefined) {
    familyId = findTemplate(view, objectId, templateId).family;
  }
  // familyId без значения: familyVersions отвечает TEMPLATE_FAMILY_NOT_FOUND.
  const versions = familyVersions(view, objectId, familyId as string);
  // Архивное семейство не развивается: сначала «Вернуть из архива».
  if (versions.some((item) => archivedFamily(view, item))) {
    throw fail('CONFLICT', 'FAMILY_ARCHIVED', TEMPLATE_BLOCKERS.FAMILY_ARCHIVED);
  }
  const source = versions.filter((item) => item.published).sort((a, b) => b.version - a.version)[0];
  if (!source) {
    throw fail(
      'CONFLICT',
      'NO_PUBLISHED_VERSION',
      'Новая версия создаётся из опубликованной версии',
    );
  }
  // Как в прототипе, черновик и номер ищутся по семейству без фильтра объекта (id семейств уникальны).
  const family = view.templates.filter((item) => item.family === source.family);
  const pending = family.find((item) => !item.published);
  if (pending) {
    return {
      templateId: pending.id,
      openTemplateId: pending.id,
      existingDraft: true,
      changed: false,
    };
  }
  view.versionCounters ||= {};
  const next = copy(source);
  next.id = ctx.nextTemplateId();
  next.version =
    Math.max(view.versionCounters[source.family] || 0, ...family.map((item) => item.version)) + 1;
  view.versionCounters[source.family] = next.version;
  next.published = false;
  next.basePublishedId = source.id;
  delete next.rev;
  delete next.revision;
  delete next.layoutAt;
  const baseSnapshot = copy(source);
  next.baseSnapshot = baseSnapshot;
  delete baseSnapshot.baseSnapshot;
  delete baseSnapshot.revision;
  next.reason = '';
  delete next.publishedAt;
  delete next.changeReport;
  stampCreated(view, next, ctx);
  view.templates.push(next);
  audit(view, ctx, `Явно создана v${next.version} на основе v${source.version}`);
  return { templateId: next.id, openTemplateId: next.id, existingDraft: false, changed: true };
}

/** proto `commitDuplicateFamily(family, sourceId)` */
export function duplicateTemplateFamily(
  view: View,
  ctx: Ctx,
  {
    objectId,
    familyId,
    sourceTemplateId,
    name,
  }: { objectId: string; familyId: string; sourceTemplateId?: string; name?: unknown },
) {
  resolveTemplatesWriteScope(view, ctx.person, objectId);
  const source = latestFamilyVersion(view, objectId, familyId);
  if (!source || source.id !== sourceTemplateId) {
    throw fail('CONFLICT', 'SOURCE_CHANGED', TEMPLATE_COMMAND_TEXTS.sourceChanged);
  }
  const title = readName(name, TEMPLATE_COMMAND_TEXTS.duplicateNameRequired);
  if (
    view.templates.some(
      (item) => item.obj === objectId && normalizeName(item.name) === normalizeName(title),
    )
  ) {
    throw fail('CONFLICT', 'NAME_TAKEN', TEMPLATE_COMMAND_TEXTS.nameTaken, { field: 'name' });
  }
  const next = copy(source);
  const id = ctx.nextTemplateId();
  Object.assign(next, { id, family: id, obj: objectId, name: title, version: 1, published: false });
  for (const key of [
    'basePublishedId',
    'baseSnapshot',
    'changeReport',
    'publishedAt',
    'publishedBy',
    'reason',
    'rev',
    'revision',
    'layoutAt',
    'layoutBehind',
  ]) {
    delete next[key];
  }
  next.duplicatedFrom = { id: source.id, family: source.family, version: source.version };
  for (const position of next.positions || []) position.positionId = `${id}:${position.code}`;
  registerCodes(view, next);
  stampCreated(view, next, ctx);
  view.templates.push(next);
  audit(view, ctx, `Дублирован шаблон ${source.name} v${source.version} → ${title} v1 (черновик)`);
  return {
    templateId: id,
    familyId: id,
    openTemplateId: id,
    message: TEMPLATE_COMMAND_TEXTS.duplicated(title),
  };
}

/**
 * proto `commitRenameFamily`: имя всех версий семейства объекта, снимков квартир и работ.
 * Пересчёт подписи упаковки (packingSignature) – область assembly_finish: хук ctx.onSnapshotRenamed.
 */
export function renameTemplateFamily(
  view: View,
  ctx: Ctx,
  { objectId, familyId, name }: { objectId: string; familyId: string; name?: unknown },
) {
  resolveTemplatesWriteScope(view, ctx.person, objectId);
  const title = readName(name, TEMPLATE_COMMAND_TEXTS.nameRequired);
  const versions = familyVersions(view, objectId, familyId);
  if (versions.every((item) => item.name === title)) return { changed: false };
  const at = ctx.now();
  for (const item of versions) {
    item.name = title;
    stampModified(view, item, ctx, at);
  }
  for (const apartment of view.apartments.filter((item) => item.obj === objectId)) {
    if (apartment.snapshot?.family === familyId) {
      apartment.snapshot.name = title;
      ctx.onSnapshotRenamed?.(apartment);
    }
    if (apartment.changeWork) {
      const work = apartment.changeWork;
      for (const key of ['source', 'target'] as const) {
        if (work[key]?.family === familyId) work[key].name = title;
      }
    }
  }
  audit(view, ctx, `Переименован шаблон: ${title}`);
  return { changed: true };
}

/**
 * proto `commitDeleteVersion` (строка «Удалить» в списке, origin 'list' – любая версия) и
 * `deleteDraft` (кнопка «Удалить черновик» в редакторе, origin 'editor' – только черновик).
 */
export function deleteTemplateVersion(
  view: View,
  ctx: Ctx,
  {
    objectId,
    templateId,
    origin = 'list',
  }: { objectId: string; templateId: string; origin?: string },
) {
  resolveTemplatesWriteScope(view, ctx.person, objectId);
  if (!['list', 'editor'].includes(origin)) {
    throw fail('VALIDATION', 'ORIGIN_INVALID', 'Некорректная команда');
  }
  const template = findTemplate(view, objectId, templateId);
  if (origin === 'editor' && template.published) {
    throw fail('CONFLICT', 'TEMPLATE_PUBLISHED', 'Опубликованная версия не удаляется из редактора');
  }
  if (versionUse(view, templateId)) {
    throw fail('CONFLICT', 'VERSION_IN_USE', TEMPLATE_COMMAND_TEXTS.versionInUse);
  }
  const previous =
    view.templates
      .filter(
        (item) =>
          item.obj === objectId &&
          item.family === template.family &&
          item.published &&
          item.id !== templateId,
      )
      .sort((a, b) => b.version - a.version)[0] || null;
  touchFamily(view, template, ctx, ctx.now());
  removeTemplates(view, [templateId]);
  audit(
    view,
    ctx,
    `${origin === 'editor' ? 'Удалён черновик' : 'Удалена версия'} ${template.name} v${template.version}`,
  );
  return {
    openTemplateId: previous?.id || null,
    draftMessage: previous
      ? TEMPLATE_COMMAND_TEXTS.draftDeletedOpened(previous.version)
      : TEMPLATE_COMMAND_TEXTS.draftDeleted,
  };
}

/** proto `commitDeleteFamily`. Аудит, как в 8.12, с идентификатором семейства; имя – в details. */
export function archiveTemplateFamily(
  view: View,
  ctx: Ctx,
  { objectId, familyId }: { objectId: string; familyId: string },
) {
  resolveTemplatesWriteScope(view, ctx.person, objectId);
  const [head] = familyVersions(view, objectId, familyId);
  const key = `${objectId}:${familyId}`;
  if (view.templateFamilies?.[key]?.archived) return { changed: false };
  touchFamily(view, head, ctx, ctx.now());
  // touchFamily создал запись семейства.
  view.templateFamilies![key].archived = true;
  audit(view, ctx, `Архивирован шаблон ${head.name}`);
  return { changed: true };
}

/**
 * «Вернуть из архива»: обратная операция к archiveTemplateFamily, то же право записи шаблонов.
 * Семейство снова доступно для назначения и замены (последняя опубликованная версия); версии,
 * назначения квартир, решения по версиям и коды не меняются. Повтор – успех без записи.
 */
export function restoreTemplateFamily(
  view: View,
  ctx: Ctx,
  { objectId, familyId }: { objectId: string; familyId: string },
) {
  resolveTemplatesWriteScope(view, ctx.person, objectId);
  const versions = familyVersions(view, objectId, familyId);
  const [head] = versions;
  const key = `${objectId}:${familyId}`;
  // Признак архива – запись семейства; у старых сохранений он мог остаться на версиях.
  const legacy = versions.filter((item) => item.archived === true);
  if (!view.templateFamilies?.[key]?.archived && !legacy.length) return { changed: false };
  touchFamily(view, head, ctx, ctx.now());
  delete view.templateFamilies![key].archived;
  for (const item of legacy) delete item.archived;
  audit(view, ctx, `Возвращён из архива шаблон ${head.name}`);
  return { changed: true, message: TEMPLATE_COMMAND_TEXTS.restored(head.name) };
}

export function deleteTemplateFamily(
  view: View,
  ctx: Ctx,
  { objectId, familyId }: { objectId: string; familyId: string },
) {
  resolveTemplatesWriteScope(view, ctx.person, objectId);
  const versions = familyVersions(view, objectId, familyId);
  if (versions.some((item) => versionUse(view, item.id))) {
    throw fail('CONFLICT', 'TEMPLATE_IN_USE', TEMPLATE_COMMAND_TEXTS.templateInUse);
  }
  removeTemplates(
    view,
    versions.map((item) => item.id),
  );
  audit(view, ctx, `Удалён шаблон ${familyId}`);
  return { removedTemplateIds: versions.map((item) => item.id), name: versions[0].name };
}
