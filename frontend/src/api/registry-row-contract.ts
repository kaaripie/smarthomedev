/**
 * Контракт строки реестра (rows[] ответа getRegistry): allowlist по стороне и типу состояния.
 *
 * v8.12: сторона застройщика (dev/manager) видит только отгруженные квартиры объекта
 * (canReadApartment), без рабочей кухни интегратора; квартира «У жителя» — архивная
 * карточка читает зафиксированный снимок, а не живую сборку. Поэтому:
 *  - external (dev/manager) — внешний реестр: подписи, статусы, признаки сервиса/доработки;
 *  - resident (строка «У жителя», любая сторона) — архивная проекция без живого состояния
 *    приборов; номенклатура и серийные номера — только в архивном документе
 *    (отдельный scoped-метод архива), не в реестре;
 *  - live (интегратор, не «У жителя») — рабочая строка для экранов сборки.
 *
 * Никогда не уходят в external/resident: bound, deviceBindings, pairingHistory, deviceChecks,
 * deviceOperation и прочие operation tokens, headBindings/headBindingFlow, идентификаторы
 * сессий, readySnapshot/handoffReceipt/residentAccount, истории производства.
 * Проекция строится из allowlist, а не удалением известных ключей: новое внутреннее поле
 * строки наружу не попадёт без явного решения. HTTP-клиент проверяет то же (fail closed).
 */

import type { Row, Template } from '../types/domain.ts';
import { attentionReasons } from '../registry-view.ts';
import { kitStatuses } from './kit-lifecycle.ts';

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const scalar = (value: unknown) => ['string', 'number', 'boolean'].includes(typeof value);
const flag = (value: unknown) => Boolean(value);
const keep = (value: unknown) => (scalar(value) ? value : undefined);
const label = (value: unknown) => (typeof value === 'string' ? value : undefined);
const count = (value: unknown) =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? value : undefined;

/** Проекция значения поля: undefined — поле в ответ не попадает. */
export type FieldShape = (value: unknown) => unknown;
type Out = Record<string, unknown>;

// Вложенный объект по явной схеме {ключ: тип}; null допустим (например, version: null).
// Неизвестный ключ — даже скалярный — в проекцию не попадает, guard его отклоняет.
const shaped = (schema: Record<string, string>) => (value: unknown) => {
  if (!record(value)) return undefined;
  const out: Out = {};
  for (const [key, type] of Object.entries(schema)) {
    const item = value[key];
    if (item === null || typeof item === type) out[key] = item;
  }
  return out;
};

// projectTemplateState (template-versions.ts) — полный список полей.
const templateState = shaped({
  key: 'string',
  label: 'string',
  version: 'number',
  pendingVersion: 'number',
  continuation: 'number',
  reason: 'string',
  blocksFinalization: 'boolean',
});

// layoutNotices (template_editor/layout.ts) + rowId из apartmentLayoutNotices.
const notice = shaped({
  kind: 'string',
  title: 'string',
  at: 'string',
  text: 'string',
  action: 'string',
  rowId: 'string',
});

const pickRef = shaped({ name: 'string', version: 'number' });

// «Целевая конфигурация» в карточке: только название и версия, без снимков шаблонов.
function changeWork(value: unknown) {
  if (!record(value)) return undefined;
  const out: Out = {};
  for (const key of ['kind', 'status']) if (typeof value[key] === 'string') out[key] = value[key];
  const target = pickRef(value.target);
  if (target) out.target = target;
  const next = pickRef((value.nextTarget as { template?: unknown } | undefined)?.template);
  if (next) out.nextTarget = { template: next };
  return out;
}

// Колонка «Изменения» и фильтр исполнителя: вид, задание, статус, назначенный сотрудник;
// для столбцов сервиса отчёта (REPORT) ещё id обращения и исполнитель.
const subset = (keys: string[]) => shaped(Object.fromEntries(keys.map((key) => [key, 'string'])));
const WORK_CASE_FIELDS = ['kind', 'workId', 'status', 'workerId'];

// Пометки размещения (proto layoutNoticeHTML): примитивы и список строк summary.
function layoutNotices(value: unknown) {
  if (!Array.isArray(value)) return undefined;
  return value.filter(record).map((item) => {
    // notice() от record всегда возвращает объект.
    const out = notice(item) as Out;
    if (Array.isArray(item.summary))
      out.summary = item.summary.filter((line: unknown) => typeof line === 'string');
    return out;
  });
}

// Признак сервиса: boolean; объектный вариант (UC-12) — только статусные подписи.
const serviceCase = subset(['id', 'status', 'worker', 'workerLabel']);
const service = (value: unknown) => (record(value) ? serviceCase(value) : flag(value));

// Причины внимания v8.12 (attentionReasons): только detail проваленных проверок.
function workflow(value: unknown) {
  const failures = (value as { failures?: unknown } | null | undefined)?.failures;
  if (!record(failures)) return undefined;
  return {
    failures: Object.fromEntries(
      Object.entries(failures).map(([key, item]) => [
        key,
        {
          detail:
            typeof (item as { detail?: unknown } | null)?.detail === 'string'
              ? (item as { detail: string }).detail
              : '',
        },
      ]),
    ),
  };
}

const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((item) => typeof item === 'string') : undefined;

const IDENTITY: Record<string, FieldShape> = {
  id: keep,
  obj: keep,
  number: keep,
  floor: keep,
  section: keep,
  additional: label,
  extra: label,
  externalId: label,
  tpl: keep,
  version: keep,
  templateLabel: label,
  templateFamily: label,
  templateLayoutRevision: count,
  templateState,
  kitKey: label,
  kitStatus: (value: unknown) =>
    Object.hasOwn(kitStatuses, value as PropertyKey) ? value : undefined,
  kitLabel: label,
  deliveryLabel: label,
  worker: keep,
  workerLabel: label,
  shipped: flag,
  resident: flag,
  service,
  serviceLabel: label,
  rework: flag,
  changeWork,
  layoutNotices,
  physicalCount: count,
  logicalCount: count,
  hasReadySnapshot: flag,
};

// Атрибуты, которые v8.12 показывает обеим сторонам в «Сохранить отчёт» (saveApartmentReport
// у застройщика строится из groupApartments(): его отгруженные строки, те же 25 колонок):
// дата/основание отгрузки, причины внимания, сервисное обращение (id, статус, исполнитель).
// Это подписи, а не рабочая телеметрия: идентификаторов приборов и токенов в них нет.
const REPORT: Record<string, FieldShape> = {
  shipdate: label,
  basis: label,
  problem: label,
  workflow,
  attentionReasons: strings,
  workCase: subset(['id', ...WORK_CASE_FIELDS, 'worker']),
};

/**
 * Фильтр «Статус комплекта» застройщика (v8.12 apartments() при managerInvites()): «Собран» —
 * a.sealed && !serviceFor(a); «Сервис и доработки» — serviceOrRework(a), у отгруженной строки
 * это inService: shipped && !resident && открытое обращение. Сервер отдаёт готовое значение,
 * сами sealed/started во внешнюю строку не уходят.
 */
export const EXTERNAL_KIT_FILTERS = Object.freeze(['packed', 'service', 'none']);
const openService = (row: Row) => Boolean(row.service) || row.workCase?.kind === 'service';
export function externalKitFilter(row: Row) {
  if (row.shipped && !row.resident && openService(row)) return 'service';
  if (row.sealed && !openService(row)) return 'packed';
  return 'none';
}
const kitFilter = (value: unknown) =>
  EXTERNAL_KIT_FILTERS.includes(value as string) ? value : undefined;

/** Внешний реестр застройщика (dev/manager): только отгруженные строки, без рабочей кухни. */
export const EXTERNAL_ROW_FIELDS: Readonly<Record<string, FieldShape>> = Object.freeze({
  ...IDENTITY,
  ...REPORT,
  kitFilter,
});

/**
 * Строка «У жителя» у интегратора: архивная карточка (archive_handoff archiveRegistryRow) плюс
 * поля v8.12-отчёта (дата/основание передачи, причины внимания, состав для счётчиков).
 */
export const RESIDENT_ROW_FIELDS: Readonly<Record<string, FieldShape>> = Object.freeze({
  ...IDENTITY,
  ...REPORT,
  sealed: flag,
});

/** Сторона и тип состояния строки → allowlist; null — рабочая строка интегратора. */
export function registryRowFields(row: Row, { external }: { external?: boolean }) {
  if (external) return EXTERNAL_ROW_FIELDS;
  if (row?.resident) return RESIDENT_ROW_FIELDS;
  return null;
}

function project(row: Row, fields: Readonly<Record<string, FieldShape>>) {
  const out: Out = {};
  const source = row as unknown as Out;
  for (const [key, shape] of Object.entries(fields)) {
    if (!(key in row) || source[key] === undefined || source[key] === null) continue;
    const value = shape(source[key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

// Состав комплекта (v8.12 saveApartmentReport: «Физических устройств», «Логических
// устройств») считается на сервере: снимок шаблона в проекцию не уходит.
function positionsOf(row: Row, templates: Template[]) {
  const template =
    row.snapshot ||
    templates.find(
      (item) =>
        item?.id === row.tpl &&
        (item.version ?? row.version) === row.version &&
        (!('obj' in item) || item.obj === row.obj),
    );
  return Array.isArray(template?.positions) ? template.positions : [];
}

function counts(row: Row, templates: Template[]) {
  const positions = positionsOf(row, templates);
  return {
    physicalCount: positions.length,
    logicalCount: positions.reduce(
      (n, p) => n + (Array.isArray(p?.channels) && p.channels.length > 1 ? p.channels.length : 1),
      0,
    ),
  };
}

/**
 * Проекция строки реестра по стороне: external — dev/manager. Серверные производные
 * (подписи, счётчики, hasReadySnapshot) сохраняются, если уже посчитаны (например, из
 * замороженного снимка архива), иначе счётчики берутся из состава конфигурации строки.
 */
export function projectRegistryRow(
  row: Row,
  { external = false, templates = [] }: { external?: boolean; templates?: Template[] } = {},
): Row {
  const fields = registryRowFields(row, { external });
  if (!fields) return row;
  // Причины внимания (v8.12 attentionReasons) — готовые строки для отчёта и вкладок.
  const derived = {
    ...counts(row, templates),
    attentionReasons: attentionReasons(row),
    ...(external && !('kitFilter' in row) ? { kitFilter: externalKitFilter(row) } : {}),
  };
  const out = project({ ...derived, ...row }, fields);
  if (external && out.attentionReasons)
    out.attentionReasons = (out.attentionReasons as string[]).filter(
      (reason) => reason !== 'Требует переназначения',
    );
  return out as unknown as Row;
}

// Значение уже в форме проекции (повторное применение ничего не меняет).
// Сравнение без учёта порядка ключей (порядок в JSON ответа не часть контракта).
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!record(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => [key, canonical(value[key])]),
  );
}
const stable = (value: unknown, shape: FieldShape) =>
  JSON.stringify(canonical(shape(value))) === JSON.stringify(canonical(value));

/**
 * HTTP response guard: строка вне allowlist стороны (лишний ключ или вложенные данные
 * сверх формы) — нарушение контракта. Возвращает false, если строку надо отклонить.
 */
export function registryRowAllowed(row: Row, { external = false }: { external?: boolean } = {}) {
  if (!record(row)) return false;
  const fields = registryRowFields(row, { external });
  if (!fields) return true;
  // Пустое значение (null/undefined) данных не несёт; иначе ключ из allowlist и форма проекции.
  return Object.entries(row).every(
    ([key, value]) =>
      value === undefined ||
      value === null ||
      (Object.hasOwn(fields, key) && stable(value, fields[key])),
  );
}

/**
 * Рабочие карты ответа (pairingSearches по объекту → rowId, settingsDebts по rowId) относятся
 * только к рабочим строкам интегратора. Строка «У жителя» и внешний реестр операционных
 * поисков/долгов (deviceId, id поиска) не получают и через соседние top-level карты.
 */
export function liveTelemetry(
  {
    pairingSearches = {},
    settingsDebts = {},
  }: {
    pairingSearches?: Record<string, unknown>;
    settingsDebts?: Record<string, unknown>;
  },
  rows: Row[],
  { external }: { external?: boolean },
) {
  const live = new Set(
    rows.filter((row) => !registryRowFields(row, { external })).map((row) => row.id),
  );
  return {
    pairingSearches: Object.fromEntries(
      Object.entries(pairingSearches).filter(([, item]) =>
        live.has((item as { rowId?: string } | null)?.rowId as string),
      ),
    ),
    settingsDebts: Object.fromEntries(
      Object.entries(settingsDebts).filter(([rowId]) => live.has(rowId)),
    ),
  };
}
