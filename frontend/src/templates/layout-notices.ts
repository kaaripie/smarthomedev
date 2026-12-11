/**
 * Пометки размещения в карточке квартиры (proto `layoutNoticeHTML`, `dismissLayoutNote`).
 * Тексты строит template_editor/layout.ts#layoutNotices; здесь – сторона, доступ и команда.
 */
import type { Person, Row, Template } from '../types/domain.ts';
import { layoutNotices, vlab } from '../template_editor/layout.ts';
import { configuration } from '../template-versions.ts';
import { TemplatesError } from './read-model.ts';
import type { TemplatesState } from './read-model.ts';

/** proto `side(p)`: застройщик, если у учётной записи есть dev или manager. */
export const integratorSide = (person: Person) =>
  Boolean(person) && !(person.roles || []).some((role) => role === 'dev' || role === 'manager');

/** DTO карточки: пометки только стороне интегратора; снимок и пломба не меняются. */
export function apartmentLayoutNotices(row: Row, templates: Template[], person: Person) {
  const config = configuration(row, templates);
  return layoutNotices(row, {
    integrator: integratorSide(person),
    configLabel: config ? vlab(config) : '',
  }).map((notice) => ({ ...notice, rowId: row.id }));
}

/**
 * proto `dismissLayoutNote(id)`: «Понятно» отмечает layoutNote.seen. Кнопка видна только
 * стороне интегратора с доступом к объекту – так же проверяется команда.
 */
export function layoutNoticeScope(
  view: TemplatesState,
  person: Person | null | undefined,
  objectId: string,
) {
  if (!person || !person.active)
    throw new TemplatesError('UNAUTHENTICATED', 'NO_ACTOR', 'Войдите в кабинет');
  const access = person.roles.includes('admin') || person.objects.includes(objectId);
  if (!integratorSide(person) || !access)
    throw new TemplatesError('FORBIDDEN', 'LAYOUT_NOTICE_DENIED', 'Нет доступа');
}

export function dismissLayoutNote(
  view: TemplatesState,
  ctx: unknown,
  input: { rowId?: string; objectId?: string },
) {
  const row = view.apartments.find(
    (item) => item.id === input.rowId && item.obj === input.objectId,
  );
  if (!row) throw new TemplatesError('NOT_FOUND', 'APARTMENT_NOT_FOUND', 'Квартира не найдена');
  const shown = row.layoutNote && !row.layoutNote.seen && !row.sealed && !row.shipped;
  if (!shown)
    throw new TemplatesError('CONFLICT', 'LAYOUT_NOTICE_GONE', 'Пометка уже не показывается');
  // shown: layoutNote задан.
  row.layoutNote!.seen = true;
  return { rowId: row.id };
}
