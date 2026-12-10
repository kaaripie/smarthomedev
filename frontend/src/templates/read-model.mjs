/**
 * Read-model области «Шаблоны» (сервер ЛК / эмулятор в демо-режиме).
 *
 * Чистые функции над состоянием в форме S прототипа v8.12:
 *   { objects[], people[], templates[], templateFamilies{'obj:family'}, apartments[] }.
 * Каждое правило – перенос ПОСЛЕДНЕГО определения функции из ref/proto.js (имя указано в JSDoc).
 * Клиент эти функции не вызывает: он получает готовый DTO (allowedActions/blockers) через API ЛК.
 */
import { effectiveRoles, engineerCapable } from '../users_object/rules.mjs';
import { archivedFamily } from './archive-state.mjs';
import { formatCompactDate } from '../cabinet-dates.mjs';
import { outsideVersionQueue } from '../template-versions.mjs';

export const CLOSED_WORK_STATUSES = Object.freeze(['Завершена', 'Отменена']);

/** Значения ACCESS_MATRIX прототипа для ключей области. 1 – чтение, 2 – изменение. */
export const TEMPLATE_ACCESS_MATRIX = Object.freeze({
  admin: { templates: 1, template_draft: 1, template_published: 1 },
  rp: { templates: 1, template_draft: 1, template_published: 1 },
  engineer: {
    templates: 1,
    template_draft: 2,
    template_published: 1,
    template_manage: 2,
    template_assign: 2,
  },
});

/**
 * Тексты блокировок. TEMPLATE_IN_USE и VERSION_IN_USE – дословно тосты прототипа (deleteFamilyRequest,
 * deleteVersionRequest). NO_PUBLISHED_VERSION – в прототипе кнопка просто disabled без подсказки;
 * текст нужен только API (UI его не показывает, чтобы не отступать от 8.12).
 */
export const TEMPLATE_BLOCKERS = Object.freeze({
  NO_PUBLISHED_VERSION: 'Новая версия создаётся из опубликованной версии',
  TEMPLATE_IN_USE: 'Шаблон используется',
  VERSION_IN_USE: 'Версия используется квартирой или незавершённой работой',
});

export class TemplatesError extends Error {
  /**
   * @param {'UNAUTHENTICATED'|'FORBIDDEN'|'NOT_FOUND'|'CONFLICT'|'VALIDATION'} code
   * @param {string} reason машинная причина
   * @param {string} message текст для пользователя
   * @param {object} [details]
   */
  constructor(code, reason, message, details) {
    super(message);
    this.code = code;
    this.reason = reason;
    this.details = details;
  }

  toJSON() {
    return {
      error: {
        code: this.code,
        reason: this.reason,
        message: this.message,
        ...(this.details ? { details: this.details } : {}),
      },
    };
  }
}

/** proto `activeChange` */
export const activeChange = (apartment) =>
  Boolean(apartment?.changeWork) && !CLOSED_WORK_STATUSES.includes(apartment.changeWork.status);

/** proto `hasBegun` */
export const hasBegun = (apartment) =>
  Boolean(
    apartment.started ||
      apartment.sealed ||
      apartment.rework ||
      apartment.shipped ||
      Object.keys(apartment.bound || {}).length ||
      Object.keys(apartment.workflow?.steps || {}).length,
  );

/** proto `cfg`: снимок квартиры или опубликованная назначенная версия. */
export const configurationOf = (state, apartment) =>
  apartment.snapshot ||
  state.templates.find((item) => item.id === apartment.tpl && item.published) ||
  null;

/** proto `vlab`: «v2» или «v3.1» при редакции размещения. */
export const versionLabel = (template) =>
  `v${template.version}${template.rev ? `.${template.rev}` : ''}`;

/** proto `latestPublishedVersion(family, objectId)` */
export function latestPublishedVersion(state, family, objectId) {
  return (
    state.templates
      .filter((item) => item.family === family && item.obj === objectId && item.published)
      .sort((a, b) => b.version - a.version)[0] || null
  );
}

/** proto `isDecisionVersion` */
export function isDecisionVersion(state, template) {
  return Boolean(
    template?.published &&
      template.version > 1 &&
      latestPublishedVersion(state, template.family, template.obj)?.id === template.id,
  );
}

/** proto `versionDecisionRequired(a, t)` */
export function versionDecisionRequired(state, apartment, template) {
  if (
    !apartment ||
    !template ||
    apartment.resident ||
    outsideVersionQueue(apartment) ||
    apartment.obj !== template.obj ||
    configurationOf(state, apartment)?.family !== template.family ||
    !hasBegun(apartment) ||
    !isDecisionVersion(state, template) ||
    apartment.version >= template.version
  ) {
    return false;
  }
  if (activeChange(apartment) && apartment.changeWork.kind === 'replace') return false;
  if (
    // Форма 8.12 ({ target }) и общей модели версий ({ family, version }, decideTemplateVersion).
    (apartment.versionDecisions || []).some(
      (item) =>
        !item.canceled &&
        (item.target === template.id ||
          (item.family === template.family && item.version === template.version)),
    )
  ) {
    return false;
  }
  if (
    apartment.templateDecision === 'keep' &&
    apartment.templateDecisionVersion === template.version
  ) {
    return false;
  }
  return true;
}

/** proto `hasVersionDecisions` */
export function hasVersionDecisions(state, template) {
  return (
    isDecisionVersion(state, template) &&
    state.apartments.some(
      (apartment) =>
        apartment.obj === template.obj && versionDecisionRequired(state, apartment, template),
    )
  );
}

/**
 * proto `versionUse`: версия назначена, лежит в снимке или в незавершённой работе.
 * Внимание: как в прототипе, проверка идёт по всем объектам (id версий глобально уникальны).
 */
export function versionUse(state, templateId) {
  return state.apartments.some(
    (apartment) =>
      apartment.tpl === templateId ||
      apartment.snapshot?.id === templateId ||
      (activeChange(apartment) &&
        [apartment.changeWork.target?.id, apartment.changeWork.source?.id].includes(templateId)),
  );
}

/** proto `appliedApts`: фактическое назначение этой версии в объекте. */
export const appliedApartments = (state, objectId, templateId) =>
  state.apartments.filter(
    (apartment) => apartment.obj === objectId && apartment.tpl === templateId,
  );

/** proto `templateFamilyMetadata` без побочного эффекта (прототип кэширует результат в S). */
export function templateFamilyMetadata(state, template) {
  const stored = state.templateFamilies?.[`${template.obj}:${template.family}`];
  if (stored) return stored;
  const versions = state.templates
    .filter((item) => item.obj === template.obj && item.family === template.family)
    .sort((a, b) => a.version - b.version);
  const first = versions[0] || template;
  const stamp = (item) => String(item.updatedAt || item.publishedAt || item.createdAt || '');
  const last = [...versions].sort((a, b) => stamp(b).localeCompare(stamp(a)))[0] || template;
  return {
    createdBy: first.createdBy || null,
    createdByName: first.createdByName || null,
    createdByEmail: first.createdByEmail || null,
    createdAt: first.createdAt || null,
    updatedBy: last.updatedBy || last.publishedBy || last.createdBy || null,
    updatedByName: last.updatedByName || last.publishedByName || last.createdByName || null,
    updatedByEmail: last.updatedByEmail || last.publishedByEmail || last.createdByEmail || null,
    updatedAt: last.updatedAt || last.publishedAt || last.createdAt || null,
  };
}

/** proto `compactAttributionDate`: «16.11.2026, 12:55 МСК» или «Не зафиксировано». */
export { formatCompactDate };

/**
 * proto `compactAttributionPerson` → DTO Attribution.
 * Имя и email берутся из штампа (зафиксированы на момент действия), иначе из справочника людей.
 */
export function attribution(state, stamp) {
  const person = (state.people || []).find((item) => item.id === stamp.updatedBy);
  const name = stamp.updatedByName || person?.name || null;
  return {
    person: name
      ? {
          id: stamp.updatedBy || null,
          name,
          email: stamp.updatedByEmail || person?.email || null,
          active: person ? person.active !== false : null,
        }
      : null,
    at: stamp.updatedAt || null,
    label: `${name || 'Не зафиксировано'} · ${formatCompactDate(stamp.updatedAt)}`,
    dateLabel: formatCompactDate(stamp.updatedAt),
  };
}

/**
 * proto `matrixLevel(key)` для ключей области: 0 при неактивном аккаунте или без доступа к объекту.
 * @returns {0|1|2}
 */
export function templatesAccessLevel(person, objectId, key = 'templates') {
  if (!person?.active || !(person.objects || []).includes(objectId)) return 0;
  return Math.max(
    0,
    ...effectiveRoles(person.roles || []).map((role) => TEMPLATE_ACCESS_MATRIX[role]?.[key] || 0),
  );
}

/**
 * proto `allow('engineer')`: доступ к объекту и роль engineer среди ролей аккаунта (admin не
 * наследует, порядок ролей не важен); смешанная с застройщиком запись — fail closed.
 */
export const canManageTemplates = (person, objectId) =>
  Boolean(
    person?.active &&
      (person.objects || []).includes(objectId) &&
      engineerCapable({ roles: person.roles || [] }),
  );

/**
 * Разрешает актора и объект для операций области. Порядок проверок совпадает с прототипом:
 * нет актора → UNAUTHENTICATED; неактивный → FORBIDDEN; объект вне доступа → NOT_FOUND;
 * роль без чтения шаблонов → FORBIDDEN (в прототипе – экран «Нет доступа»).
 * @param {object} state представление области (objects, templates, …)
 * @param {{id: string, roles: string[], objects: string[], active: boolean}|null} person
 */
export function resolveTemplatesScope(state, person, objectId) {
  if (!person)
    throw new TemplatesError('UNAUTHENTICATED', 'UNKNOWN_ACTOR', 'Требуется вход в систему');
  if (!person.active)
    throw new TemplatesError('FORBIDDEN', 'ACCOUNT_INACTIVE', 'Аккаунт деактивирован');
  const object = state.objects.find((item) => item.id === objectId);
  if (!object || !(person.objects || []).includes(objectId)) {
    throw new TemplatesError('NOT_FOUND', 'OBJECT_NOT_FOUND', 'Объект не найден');
  }
  if (object.type === 'hotel') {
    // В прототипе у отеля нет пункта «Шаблоны» (меню «Помещения / Пользователи / Об объекте»).
    throw new TemplatesError(
      'NOT_FOUND',
      'TEMPLATES_NOT_SUPPORTED',
      'Шаблоны недоступны для объекта',
    );
  }
  if (templatesAccessLevel(person, objectId) < 1) {
    throw new TemplatesError(
      'FORBIDDEN',
      'TEMPLATES_READ_DENIED',
      'Просмотр доступен инженеру, администратору и РП интегратора в доступных объектах.',
    );
  }
  return { person, object, canManage: canManageTemplates(person, objectId) };
}

/** Только для изменяющих операций: allow('engineer'). */
export function resolveTemplatesWriteScope(state, person, objectId) {
  const scope = resolveTemplatesScope(state, person, objectId);
  if (!scope.canManage) {
    throw new TemplatesError(
      'FORBIDDEN',
      'TEMPLATES_WRITE_DENIED',
      'Изменение шаблонов доступно инженеру',
    );
  }
  return scope;
}

/** proto `latestFamilyVersion`: последняя по номеру версия семейства (может быть черновиком). */
export function latestFamilyVersion(state, objectId, family) {
  return (
    state.templates
      .filter((item) => item.obj === objectId && item.family === family)
      .sort((a, b) => b.version - a.version)[0] || null
  );
}

/** proto `templateRows`: подстрока «<имя> v<версия>» без учёта регистра. */
export function matchesTemplateQuery(template, query) {
  if (!query) return true;
  return `${template.name} v${template.version}`
    .toLowerCase()
    .includes(String(query).toLowerCase());
}

/**
 * Операция listTemplateFamilies – DTO страницы «Шаблоны» (proto `templates` + `templateTable`).
 * @param {object} state
 * @param {{person: object, objectId: string, q?: string}} input
 */
export function buildTemplateFamilyList(state, { person, objectId, q = '' }) {
  const { object, canManage } = resolveTemplatesScope(state, person, objectId);
  if (typeof q !== 'string' || q.length > 200) {
    throw new TemplatesError('VALIDATION', 'QUERY_INVALID', 'Некорректная строка поиска');
  }
  const groups = new Map();
  for (const template of state.templates) {
    if (template.obj !== objectId || !matchesTemplateQuery(template, q)) continue;
    if (!groups.has(template.family)) groups.set(template.family, []);
    groups.get(template.family).push(template);
  }
  const families = [...groups].map(([familyId, matched]) => {
    const head = matched[0];
    const archived = archivedFamily(state, head);
    const published = state.templates.filter(
      (item) => item.obj === objectId && item.family === familyId && item.published,
    );
    // Как в прототипе: занятость семейства проверяется по всем версиям семейства, а не только найденным.
    const familyInUse = state.templates
      .filter((item) => item.family === familyId)
      .some((item) => versionUse(state, item.id));
    const familyActions = [];
    const familyBlockers = {};
    if (canManage) {
      familyActions.push('newVersion', 'duplicate', 'rename', 'delete');
      if (!archived) familyActions.push('archive');
      if (!published.length) {
        familyBlockers.newVersion = {
          reason: 'NO_PUBLISHED_VERSION',
          message: TEMPLATE_BLOCKERS.NO_PUBLISHED_VERSION,
        };
      }
      if (familyInUse) {
        familyBlockers.delete = {
          reason: 'TEMPLATE_IN_USE',
          message: TEMPLATE_BLOCKERS.TEMPLATE_IN_USE,
        };
      }
    }
    const versions = [...matched]
      .sort((a, b) => b.version - a.version)
      .map((template) => {
        const actions = ['open'];
        const blockers = {};
        if (canManage) {
          if (template.version > 1) actions.push('report');
          if (hasVersionDecisions(state, template)) actions.push('decisions');
          actions.push('delete', 'export');
          if (versionUse(state, template.id)) {
            blockers.delete = {
              reason: 'VERSION_IN_USE',
              message: TEMPLATE_BLOCKERS.VERSION_IN_USE,
            };
          }
        }
        actions.push('showApplied');
        return {
          id: template.id,
          familyId,
          version: template.version,
          label: versionLabel(template),
          status: template.published ? 'published' : 'draft',
          statusLabel: template.published ? 'Опубликована' : 'Черновик',
          attribution: attribution(state, template),
          appliedCount: appliedApartments(state, objectId, template.id).length,
          positionsCount: (template.positions || []).length,
          scenariosCount: (template.scenarios || []).length,
          allowedActions: actions,
          blockers,
        };
      });
    const source = canManage ? latestFamilyVersion(state, objectId, familyId) : null;
    return {
      familyId,
      name: head.name,
      archived,
      // Основа для «Дублировать шаблон» (proto duplicateFamily); сервер сверяет её при подтверждении.
      duplicateSource: source
        ? { templateId: source.id, version: source.version, published: Boolean(source.published) }
        : null,
      attribution: attribution(state, templateFamilyMetadata(state, head)),
      allowedActions: familyActions,
      blockers: familyBlockers,
      versions,
    };
  });
  const familyCount = new Set(
    state.templates.filter((item) => item.obj === objectId).map((item) => item.family),
  ).size;
  return {
    object: { id: object.id, name: object.name },
    mode: canManage ? 'manage' : 'view',
    subtitle: `${object.name} · Шаблонов: ${familyCount}`,
    // export: операция есть в контракте, но в UI 8.12 недостижима (нет чекбоксов) – решение /root.
    capabilities: { create: canManage, import: canManage, export: canManage },
    query: q,
    families: families.sort((a, b) => Number(a.archived) - Number(b.archived)),
  };
}
