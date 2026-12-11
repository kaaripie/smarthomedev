/**
 * Отчёт об изменениях версии и проверки перед выпуском (последние определения proto.js v8.12):
 * configDiff, changeWorkCategories, codeIssues, previousVersion. Тексты – дословно.
 * Каталог устройств (cat) – тот же, что у редактора: catalogV812() из template_editor/catalog.ts.
 */
import type { Catalog } from '../template_editor/catalog.ts';
import type { DiffEntry, Position, Template } from '../types/domain.ts';
import { categoryOf } from '../template_editor/catalog.ts';
import { physicalChannels } from '../template_editor/compatibility.ts';
import { pinSize } from '../template_editor/layout.ts';
import { settingsHash } from '../template_editor/settings.ts';

export const REPORT_TEXTS = Object.freeze({
  title: 'Изменения и категории работ',
  columns: Object.freeze(['Изменение', 'Тип изменения', 'Категории работ']),
  empty: 'Конфигурационных изменений нет. Дополнительные работы не требуются.',
  reasonPrefix: 'Обоснование выпуска: ',
  reasonPending: 'Заполняется при публикации',
});

const WORK_CATEGORIES: Readonly<Record<string, string[]>> = Object.freeze({
  'Первичная конфигурация': ['Первичная наладка'],
  Описание: ['Без вмешательства наладчика'],
  'Физический состав': [
    'Изменение состава',
    'Подключение и маркировка затронутых приборов',
    'Проверки устройств и зависимых сценариев',
    'Пересчёт и упаковка',
  ],
  'Головные устройства': [
    'Отключение / переподключение',
    'Проверки головы и зависимых устройств',
    'Проверки сценариев',
    'Повторная упаковка',
  ],
  'Названия и размещение': [
    'Применение названий и комнат',
    'Проверка размещения и связанных функций',
    'Обновление схемы и упаковка',
  ],
  'Параметры устройств': [
    'Применение настроек',
    'Проверки затронутых устройств и сценариев',
    'Повторная упаковка',
  ],
  Сценарии: [
    'Применение сценариев',
    'Проверки изменённых и зависимых сценариев',
    'Повторная упаковка',
  ],
  'Дополнительные проверки': ['Новые и изменённые пункты проверки', 'Повторная упаковка'],
});

/** proto `changeWorkCategories`. */
export const changeWorkCategories = (item: { type: string }) =>
  WORK_CATEGORIES[item.type] || ['Проверка изменений инженером'];

const copy = (value: unknown) => (value === undefined ? undefined : structuredClone(value));
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const namesAndRooms = (p: Position) => [
  p.name,
  p.room,
  (p.channels || []).map((c) => [c.index, c.name, c.room]),
];

/** proto `previousVersion`: последняя опубликованная версия семейства ниже данной. */
export function previousVersion(templates: Template[], t: Template) {
  return (
    templates
      .filter(
        (v) => v.obj === t.obj && v.family === t.family && v.published && v.version < t.version,
      )
      .sort((a, b) => b.version - a.version)[0] || null
  );
}

/** proto `configDiff(old, t)` → [{ type, label, codes, before, after }]. */
export function configDiff(
  cat: Catalog,
  old: Template | null | undefined,
  t: Template,
): DiffEntry[] {
  const out: DiffEntry[] = [];
  const add = (
    type: string,
    label: string,
    codes: string[] = [],
    before: unknown = null,
    after: unknown = null,
  ) => out.push({ type, label, codes, before: copy(before), after: copy(after) });
  const positions = t.positions || [];
  if (!old) {
    add(
      'Первичная конфигурация',
      'Создана первая версия',
      positions.map((p) => p.code),
    );
    return out;
  }
  const prev = new Map((old.positions || []).map((p) => [p.code, p]));
  const next = new Map(positions.map((p) => [p.code, p]));
  for (const p of positions) {
    const b = prev.get(p.code);
    if (!b) {
      add('Физический состав', 'Добавить ' + p.code, [p.code], null, p);
      continue;
    }
    if (
      p.model !== b.model ||
      p.type !== b.type ||
      physicalChannels(cat, p) !== physicalChannels(cat, b)
    )
      add(
        categoryOf(cat, p) === 'head' || categoryOf(cat, b) === 'head'
          ? 'Головные устройства'
          : 'Физический состав',
        'Заменить модель ' + p.code,
        [p.code],
        b,
        p,
      );
    if (p.parent !== b.parent)
      add('Головные устройства', 'Переподключить ' + p.code, [p.code], b.parent, p.parent);
    if (!same(namesAndRooms(p), namesAndRooms(b)))
      add(
        'Названия и размещение',
        'Названия / комнаты ' + p.code,
        [p.code],
        { name: b.name, room: b.room, channels: b.channels },
        { name: p.name, room: p.room, channels: p.channels },
      );
    if (!same([settingsHash(cat, p)], [settingsHash(cat, b)]))
      add('Параметры устройств', 'Настройки ' + p.code, [p.code], b, p);
  }
  for (const p of old.positions || [])
    if (!next.has(p.code)) add('Физический состав', 'Удалить ' + p.code, [p.code], p, null);
  if (
    !same(old.rooms, t.rooms) ||
    !same(old.image, t.image) ||
    !same(old.pins, t.pins) ||
    pinSize(old) !== pinSize(t)
  )
    add(
      'Названия и размещение',
      'Схема, комментарии к размещению / состав комнат',
      [],
      { rooms: old.rooms, pins: old.pins },
      { rooms: t.rooms, pins: t.pins },
    );
  const olds = new Map((old.scenarios || []).map((v) => [v.id, v]));
  for (const v of t.scenarios || []) {
    const b = olds.get(v.id);
    if (!same(b, v)) add('Сценарии', (b ? 'Изменён: ' : 'Добавлен: ') + v.name, [], b || null, v);
    olds.delete(v.id);
  }
  for (const v of olds.values()) add('Сценарии', 'Удалён: ' + v.name, [], v, null);
  if (
    !same(
      [old.engineerChecks, old.extra, old.offlineChecks],
      [t.engineerChecks, t.extra, t.offlineChecks],
    )
  )
    add(
      'Дополнительные проверки',
      'Изменён перечень / инструкции проверок',
      [],
      { engineerChecks: old.engineerChecks, extra: old.extra, offlineChecks: old.offlineChecks },
      { engineerChecks: t.engineerChecks, extra: t.extra, offlineChecks: t.offlineChecks },
    );
  if (!same([old.description, old.notes], [t.description, t.notes]))
    add(
      'Описание',
      'Информационный текст без изменения настроек',
      [],
      [old.description, old.notes],
      [t.description, t.notes],
    );
  return out;
}

/** Строки таблицы отчёта: [Изменение, Тип изменения, Категории работ]. */
export const reportRows = (diff: DiffEntry[]) =>
  diff.map((item) => ({
    label: item.label,
    type: item.type,
    categories: changeWorkCategories(item).join('; '),
  }));

/** proto `codeIssues(t)`: коды позиций относительно baseSnapshot и реестра кодов семейства. */
export function codeIssues(t: Template, ledger: Record<string, string> = {}) {
  const prev = t.baseSnapshot;
  const errors: string[] = [];
  if (!prev) return errors;
  const codes = new Map((prev.positions || []).map((p) => [p.code, p]));
  const ids = new Map((prev.positions || []).map((p) => [p.positionId, p]));
  for (const p of t.positions || []) {
    if (ids.has(p.positionId) && ids.get(p.positionId)!.code !== p.code)
      errors.push('Код ' + ids.get(p.positionId)!.code + ' изменять нельзя');
    if (!codes.has(p.code) && ledger[p.code] && ledger[p.code] !== p.positionId)
      errors.push('Код ' + p.code + ' уже выдавался');
    if (ledger[p.code] && ledger[p.code] !== p.positionId && !codes.has(p.code))
      errors.push('Код ' + p.code + ' зарезервирован');
    if (codes.has(p.code) && codes.get(p.code)!.positionId !== p.positionId)
      errors.push('Код ' + p.code + ' занят другой позицией');
  }
  return errors;
}
