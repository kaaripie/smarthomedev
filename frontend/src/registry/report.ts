// Отчёт «Сохранить отчёт» реестра квартир — перенос saveApartmentReport() из v8.12.
// Состав: все строки, которые API ЛК вернул текущему пользователю (сервер уже применил
// права доступа: у застройщика — только отгруженные). Вкладка, фильтры и галочки не учитываются.
import type { Role, Row, Template } from '../types/domain.ts';
import type { RegistryCapabilities, RegistryWorker } from '../api/types/index.ts';

/** Объект отчёта: только из ответа API (reportAccess). */
export interface ReportObject {
  id: string;
  name: string;
}
/** Сотрудник справочника реестра (workers), возможно с objectId/obj. */
type ReportWorker = Pick<RegistryWorker, 'id' | 'name'> & Record<string, unknown>;

export interface ReportRowOptions {
  object: ReportObject;
  stamp: string;
  stages?: Record<string, string>;
  templates?: Template[];
  workers?: ReportWorker[];
}
import { attentionReasons as fallbackAttention, templateStateOf } from '../registry-view.ts';
import { xlsxBytes } from './xlsx.ts';

export const REPORT_TITLE = 'Все доступные квартиры объекта, независимо от фильтров';
export const REPORT_COLUMNS = Object.freeze([
  'Дата и время снимка',
  'ID объекта',
  'Объект',
  'Внешний ID',
  'Квартира',
  'Секция',
  'Дополнительно',
  'Этаж',
  'Статус комплекта',
  'Сервис / доработка',
  'Статус отгрузки',
  'Шаблон',
  'Версия шаблона',
  'Состояние шаблона',
  'Причина сохранения версии',
  'Исполнитель сборки',
  'Сервисное обращение',
  'Статус обращения',
  'Исполнитель сервиса',
  'Дата отгрузки',
  'Основание отгрузки',
  'Требует внимания',
  'Причина проблемы',
  'Физических приборов',
  'Логических устройств',
]);
export const REPORT_WIDTHS = Object.freeze([
  27, 15, 32, 20, 14, 12, 12, 24, 12, 22, 27, 17, 24, 45, 26, 22, 20, 26, 18, 40, 18, 42,
]);
export const REPORT_TEXT_COLUMNS = Object.freeze([3, 4, 6]);
const SCOPE =
  'Все доступные квартиры объекта; вкладка, фильтры и галочки не ограничивают выгрузку.';
const SERVICE_NOTE = 'Отдельный признак статуса комплекта; не меняет статус отгрузки.';
const UNASSIGNED = 'Не назначен';

const order = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
export const compareApartmentNumbers = (
  a: { number?: string | number | null },
  b: { number?: string | number | null },
) => order.compare(String(a.number ?? '').trim(), String(b.number ?? '').trim());

const pad = (n: number) => String(n).padStart(2, '0');

// Метка времени как toLocaleString('ru-RU') + ' UTC±HH:MM' в часовом поясе браузера.
// offsetMinutes передаётся явно в тестах, иначе берётся из браузера.
export function reportClock(when = new Date(), offsetMinutes = -when.getTimezoneOffset()) {
  const local = new Date(when.getTime() + offsetMinutes * 60000);
  const date = `${pad(local.getUTCDate())}.${pad(local.getUTCMonth() + 1)}.${local.getUTCFullYear()}`;
  const time = `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}`;
  const abs = Math.abs(offsetMinutes);
  const zone = `UTC${offsetMinutes >= 0 ? '+' : '-'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
  return {
    stamp: `${date}, ${time}`,
    zone,
    day: `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`,
    iso: when.toISOString(),
  };
}

function serviceCase(row: Row) {
  if (row.service && typeof row.service === 'object') return row.service;
  if (row.workCase?.kind === 'service') return row.workCase;
  return null;
}

// An object-scoped DTO may omit redundant object ids. An explicit foreign id
// is never evidence of access, even if a template/worker id happens to match.
function withinObject(item: unknown, objectId: string | undefined) {
  return Boolean(
    item &&
      typeof item === 'object' &&
      ['objectId', 'obj'].every(
        (key) => !(key in item) || (item as Record<string, unknown>)[key] === objectId,
      ),
  );
}

function positionsOf(row: Row, templates: Template[], objectId: string) {
  const template =
    row.snapshot ||
    templates.find(
      (item) =>
        withinObject(item, objectId) &&
        item.id === row.tpl &&
        (item.version ?? row.version) === row.version,
    );
  if (!withinObject(template, objectId)) return [];
  return Array.isArray(template?.positions) ? template.positions : [];
}

const logicalCount = (positions: Array<{ channels?: unknown[] } | null | undefined>) =>
  positions.reduce(
    (n: number, p) =>
      n + (Array.isArray(p?.channels) && p.channels.length > 1 ? p.channels.length : 1),
    0,
  );

const personName = (
  id: string | null | undefined,
  workers: ReportWorker[],
  label: string | undefined,
  objectId: string,
) =>
  label ||
  workers.find((item) => withinObject(item, objectId) && item.id === id)?.name ||
  UNASSIGNED;

// Одна строка листа «Квартиры». Серверные проекции (kitLabel, templateLabel, workerLabel,
// templateState, attentionReasons, physicalCount/logicalCount) имеют приоритет над расчётом.
export function reportRow(
  row: Row,
  { object, stamp, stages = {}, templates = [], workers = [] }: ReportRowOptions,
) {
  const service = serviceCase(row);
  const reasons = Array.isArray(row.attentionReasons)
    ? row.attentionReasons
    : fallbackAttention(row);
  const positions = positionsOf(row, templates, object.id);
  return [
    stamp,
    object.id,
    object.name,
    row.externalId || '',
    String(row.number),
    row.section,
    String(row.extra ?? row.additional ?? ''),
    row.floor ?? '',
    row.kitLabel || stages[row.kitKey as string] || '',
    row.service ? 'Сервис' : row.rework || row.manualReturnActive ? 'Доработка' : 'Нет',
    row.resident ? 'У жителя' : row.shipped ? 'У застройщика' : 'Не отгружен',
    row.templateLabel || UNASSIGNED,
    row.version ? `v${row.version}` : '',
    templateStateOf(row).label,
    row.templateState?.reason || '',
    personName(row.worker, workers, row.workerLabel, object.id),
    service?.id || '',
    service?.status || '',
    service
      ? personName(
          service.worker as string | undefined,
          workers,
          service.workerLabel as string | undefined,
          object.id,
        )
      : '',
    row.shipdate || '',
    row.basis || '',
    reasons.length ? 'Да' : 'Нет',
    reasons.join('; '),
    Number.isInteger(row.physicalCount) ? row.physicalCount : positions.length,
    Number.isInteger(row.logicalCount) ? row.logicalCount : logicalCount(positions),
  ];
}

export function buildApartmentReport({
  rows,
  object,
  userName = '',
  stages,
  templates,
  workers,
  now = new Date(),
  offsetMinutes,
}: Omit<ReportRowOptions, 'stamp'> & {
  rows: Row[];
  userName?: string;
  now?: Date;
  offsetMinutes?: number;
}) {
  if (!Array.isArray(rows)) throw new TypeError('rows must be an array');
  if (!object?.id) throw new TypeError('object.id is required');
  if (!rows.every((row) => withinObject(row, object.id))) {
    throw new TypeError('Не удалось проверить принадлежность квартир объекту');
  }
  const clock = reportClock(now, offsetMinutes ?? -now.getTimezoneOffset());
  const stamp = `${clock.stamp} ${clock.zone}`;
  const data = [...rows]
    .sort(compareApartmentNumbers)
    .map((row) => reportRow(row, { object, stamp, stages, templates, workers }));
  const sheets = [
    {
      name: 'Квартиры',
      rows: [[...REPORT_COLUMNS], ...data],
      textColumns: [...REPORT_TEXT_COLUMNS],
      widths: [...REPORT_WIDTHS],
    },
    {
      name: 'Об отчёте',
      filter: false,
      rows: [
        ['Параметр', 'Значение'],
        ['Объект', object.name],
        ['ID объекта', object.id],
        ['Дата и время формирования', stamp],
        ['Дата снимка (ISO)', clock.iso],
        ['Квартир в отчёте', data.length],
        ['Состав отчёта', SCOPE],
        ['Пользователь', userName],
        ['Сервис', SERVICE_NOTE],
      ],
      widths: [30, 100],
    },
  ];
  return {
    filename: `Квартиры-${object.id}-${clock.day}.xlsx`,
    sheets,
    count: data.length,
    // Тост v8.12 — без часового пояса.
    message: `Отчёт сохранён: ${data.length} квартир · ${clock.stamp}`,
  };
}

export const reportBytes = (report: Pick<ReturnType<typeof buildApartmentReport>, 'sheets'>) =>
  xlsxBytes(report.sheets);

// Роли, для которых проекция registry.rows совпадает с groupApartments() v8.12: у интегратора —
// все квартиры объекта, у застройщика/менеджера — только отгруженные (кнопка в apartments()
// общая для сторон). Строки застройщика — серверная проекция по allowlist
// (api/registry-row-contract.ts): атрибуты отчёта есть, рабочей телеметрии нет.
export const REPORT_ROLES: readonly string[] = Object.freeze([
  'engineer',
  'rp',
  'admin',
  'tech',
  'dev',
  'manager',
]);

const filled = (value: unknown) => typeof value === 'string' && Boolean(value.trim());

// Доступность «Сохранить отчёт»: объект берётся только из ответа API (objectId/objectLabel).
/** Поля снимка реестра, по которым решается доступность отчёта. */
export interface ReportRegistry {
  apiMode?: string;
  session?: { role?: string } | null;
  capabilities?: Record<string, Partial<RegistryCapabilities> | undefined>;
  rows?: unknown;
  objectId?: unknown;
  objectLabel?: unknown;
}

export function reportAccess(
  registry: ReportRegistry | null | undefined,
  role: Role,
): { visible: boolean; object: ReportObject | null } {
  if (!registry || !REPORT_ROLES.includes(role)) return { visible: false, object: null };
  if (
    (registry.apiMode === 'http' && registry.session?.role !== role) ||
    registry.capabilities?.[role]?.report === false ||
    !Array.isArray(registry.rows) ||
    !registry.rows.every((row) => withinObject(row, registry.objectId as string))
  )
    return { visible: false, object: null };
  if (!filled(registry.objectId) || !filled(registry.objectLabel))
    return { visible: false, object: null };
  // filled() выше: objectId и objectLabel — непустые строки.
  return {
    visible: true,
    object: { id: registry.objectId as string, name: registry.objectLabel as string },
  };
}
