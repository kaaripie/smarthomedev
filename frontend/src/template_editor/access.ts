/**
 * Права и общие выборки для эмулятора сервера ЛК области «Редактор шаблона».
 * Значения ACCESS_MATRIX прототипа v8.12 (стр. 13) для ключей шаблонов; проверки — matrixLevel,
 * allow('engineer'), latestPublishedVersion, versionUse (proto.js стр. 157, 767, 1000–1006).
 * Интеграция: при подключении к ядру эмулятора /root заменить общим ACCESS_MATRIX (значения те же).
 */

import type { CabinetState, Person, Template } from '../types/domain.ts';
import { effectiveRoles, engineerCapable } from '../users_object/rules.ts';
import { formatCompactDate } from '../cabinet-dates.ts';

export const TEMPLATE_ACCESS = Object.freeze({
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

export class TemplateEditorError extends Error {
  /** 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'VALIDATION'. */
  declare code: string;
  declare reason: string;
  declare details: unknown;
  constructor(code: string, reason: string, message: string, details?: unknown) {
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

/** matrixLevel: 0 при неактивном аккаунте или без доступа к объекту. */
export function accessLevel(person: Person, objectId: string, key: string) {
  if (!person?.active || !(person.objects || []).includes(objectId)) return 0;
  return Math.max(
    0,
    ...effectiveRoles(person.roles || []).map(
      (role) =>
        (TEMPLATE_ACCESS as Readonly<Record<string, Readonly<Record<string, number>>>>)[role]?.[
          key
        ] || 0,
    ),
  );
}

/**
 * allow('engineer'): роль engineer среди ролей аккаунта (admin не наследует, порядок не важен);
 * смешанная с застройщиком запись — fail closed (users_object/rules.ts engineerCapable).
 */
export const isEngineer = (person: Person, objectId: string) =>
  Boolean(
    person?.active &&
      (person.objects || []).includes(objectId) &&
      engineerCapable({ roles: person.roles || [] }),
  );

export function resolveScope(state: CabinetState, actorId: string, objectId: string) {
  const person = (state.people || []).find((p) => p.id === actorId);
  if (!person)
    throw new TemplateEditorError('UNAUTHENTICATED', 'UNKNOWN_ACTOR', 'Требуется вход в систему');
  if (!person.active)
    throw new TemplateEditorError('FORBIDDEN', 'ACCOUNT_INACTIVE', 'Аккаунт деактивирован');
  const object = (state.objects || []).find((o) => o.id === objectId);
  if (!object || !(person.objects || []).includes(objectId))
    throw new TemplateEditorError('NOT_FOUND', 'OBJECT_NOT_FOUND', 'Объект не найден');
  return { person, object };
}

export function latestPublishedVersion(state: CabinetState, family: string, objectId: string) {
  return (
    state.templates
      .filter((t) => t.family === family && t.obj === objectId && t.published)
      .sort((a, b) => b.version - a.version)[0] || null
  );
}

const CLOSED = ['Завершена', 'Отменена'];
/** versionUse: версия назначена, лежит в снимке или в незавершённой работе. */
export function versionUse(state: CabinetState, templateId: string) {
  return (state.apartments || []).some(
    (a) =>
      a.tpl === templateId ||
      a.snapshot?.id === templateId ||
      (a.changeWork &&
        !CLOSED.includes(a.changeWork.status) &&
        [a.changeWork.target?.id, a.changeWork.source?.id].includes(templateId)),
  );
}

/** «дд.мм.гггг, чч:мм МСК» или «Не зафиксировано» (compactAttributionDate). */
export { formatCompactDate };

/** Строка «Последнее сохранённое изменение» (templateVersionAttribution). */
export function attribution(state: CabinetState, t: Template) {
  const person = (state.people || []).find((p) => p.id === t.updatedBy);
  const name = t.updatedByName || person?.name || null;
  return {
    person: name
      ? { id: t.updatedBy || null, name, email: t.updatedByEmail || person?.email || null }
      : null,
    at: t.updatedAt || null,
    label: (name || 'Не зафиксировано') + ' · ' + formatCompactDate(t.updatedAt),
    dateLabel: formatCompactDate(t.updatedAt),
  };
}
