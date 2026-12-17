/**
 * Назначение шаблона квартире: общие правила трёх входов UI – «Добавить квартиру», карточка
 * квартиры без шаблона и «Назначить квартирам» в редакторе опубликованной версии – и массового
 * назначения реестра. Команда одна: previewAssignment → assign с kind 'template' (право – как у
 * реестра, capabilities.template). createApartment принимает необязательный templateId и
 * назначает тот же шаблон тем же правилом в одной записи.
 */
import type { CabinetState, Row, Template } from '../types/domain.ts';
import { archivedFamily } from './archive-state.ts';
import { templateStateOf } from '../registry-view.ts';

const clone = <T>(value: T): T => structuredClone(value);

/**
 * Шаблоны для назначения: последняя опубликованная версия каждого семейства (все объекты).
 * Архивное семейство остаётся в списке с archived: true – реестр показывает его в фильтрах и
 * подписях, но назначить его нельзя.
 */
export function latestPublishedTemplates(
  state: Pick<CabinetState, 'templates' | 'templateFamilies'>,
) {
  const latest = new Map<string, Template>();
  for (const t of state.templates) {
    const key = `${t.obj}:${t.family}`;
    if (t.published && (!latest.has(key) || latest.get(key)!.version < t.version))
      latest.set(key, t);
  }
  return [...latest.values()].map((t): Template & { archived?: boolean } =>
    archivedFamily(state, t) ? { ...t, archived: true } : t,
  );
}

/** Сервер: допустимые цели назначения в объекте – последняя опубликованная версия, не архив. */
export function assignableTemplates(
  state: Pick<CabinetState, 'templates' | 'templateFamilies'>,
  objectId: string,
) {
  return latestPublishedTemplates(state).filter((t) => t.obj === objectId && !t.archived);
}

/** Строка после назначения шаблона (до начала сборки): снимок версии, сборка не начата. */
export function withAssignedTemplate(row: Row, target: Template): Row {
  return {
    ...row,
    tpl: target.id,
    version: target.version,
    snapshot: clone(target),
    started: false,
    paused: false,
  };
}

/**
 * Клиент: варианты выпадающего списка из registry.templates (сервер уже отфильтровал объект).
 * Р-133: назначается шаблон, а не версия – в списке только название; цель команды – последняя
 * опубликованная версия семейства, до начала сборки квартира идёт за новыми публикациями.
 */
export function templateChoices(templates: ReadonlyArray<Template & { archived?: boolean }> = []) {
  return templates
    .filter((t) => t.published !== false && !t.archived)
    .map((t) => ({ value: t.id, label: t.name || t.id }))
    .sort((a, b) => a.label.localeCompare(b.label, 'ru'));
}

/** Квартира без шаблона: кандидат на назначение из карточки и из редактора. */
export const withoutTemplate = (row: Row) =>
  !row.resident && !row.shipped && templateStateOf(row).key === 'none';

/** Квартиры объекта без шаблона в порядке номеров (список модалки «Назначить квартирам»). */
export function apartmentsWithoutTemplate(rows: readonly Row[] = []) {
  return rows
    .filter(withoutTemplate)
    .sort((a, b) => String(a.number).localeCompare(String(b.number), 'ru', { numeric: true }));
}

export const ASSIGN_TEMPLATE_TEXTS = Object.freeze({
  none: 'Шаблон не назначен',
  skip: 'Без шаблона',
  noTemplates: 'Нет опубликованных шаблонов объекта',
  noApartments: 'Все квартиры объекта уже с шаблоном',
  assigned: (number: unknown, label: string) => `Квартире ${number} назначен шаблон ${label}`,
  assignedMany: (count: number, label: string) => `Шаблон ${label} назначен квартирам: ${count}`,
  skipped: (count: number) => `Пропущено: ${count}`,
  confirmOne: (number: unknown, label: string) =>
    `Квартире ${number} будет назначен шаблон ${label}. Сборка не начнётся: наладчик начнёт её по своей задаче.`,
  confirmMany:
    'Шаблон назначается только квартирам без шаблона. Сборка не начнётся: наладчики начнут её по своим задачам.',
});
