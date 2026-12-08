/**
 * Пометки размещения в карточке квартиры (proto `layoutNoticeHTML`, `dismissLayoutNote`).
 * Тексты строит template_editor/layout.mjs#layoutNotices; здесь – сторона, доступ и команда.
 */
import { layoutNotices, vlab } from '../template_editor/layout.mjs';
import { configuration } from '../template-versions.mjs';
import { TemplatesError } from './read-model.mjs';

/** proto `side(p)`: застройщик, если у учётной записи есть dev или manager. */
export const integratorSide = (person) =>
  Boolean(person) && !(person.roles || []).some((role) => role === 'dev' || role === 'manager');

/** DTO карточки: пометки только стороне интегратора; снимок и пломба не меняются. */
export function apartmentLayoutNotices(row, templates, person) {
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
export function layoutNoticeScope(view, person, objectId) {
  if (!person || !person.active)
    throw new TemplatesError('UNAUTHENTICATED', 'NO_ACTOR', 'Войдите в кабинет');
  const access = person.roles.includes('admin') || person.objects.includes(objectId);
  if (!integratorSide(person) || !access)
    throw new TemplatesError('FORBIDDEN', 'LAYOUT_NOTICE_DENIED', 'Нет доступа');
}

export function dismissLayoutNote(view, ctx, input) {
  const row = view.apartments.find(
    (item) => item.id === input.rowId && item.obj === input.objectId,
  );
  if (!row) throw new TemplatesError('NOT_FOUND', 'APARTMENT_NOT_FOUND', 'Квартира не найдена');
  const shown = row.layoutNote && !row.layoutNote.seen && !row.sealed && !row.shipped;
  if (!shown)
    throw new TemplatesError('CONFLICT', 'LAYOUT_NOTICE_GONE', 'Пометка уже не показывается');
  row.layoutNote.seen = true;
  return { rowId: row.id };
}
