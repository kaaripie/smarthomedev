import type { Row, Template, TemplateStateView } from './types/domain.ts';
import { templateStates } from './template-versions.ts';
import { apartmentMeta } from './registry/apartment-params.ts';

export { templateStates };
/**
 * Цвет бейджа статуса комплекта — одна таблица для реестра, карточки, отгрузок, «Работ» и
 * диалогов. Группы: зелёный (positive) — только итог («Собран», «У жителя»); серый (default) —
 * не начат; синий (info) — в работе; оранжевый (warning) — пауза, доработка (любая: назначена,
 * в работе, пауза) и сервис (Р-112).
 * Ключи этапов — row.kitKey; rework* и service — дополнительные бейджи kitBadges.
 */
export const kitViews = {
  design: 'default',
  ready: 'default',
  assembly: 'info',
  pause: 'warning',
  longPause: 'warning',
  packed: 'positive',
  rework: 'warning',
  reworkPaused: 'warning',
  reworkNeeded: 'warning',
  service: 'warning',
} as const;
export type KitBadgeView = (typeof kitViews)[keyof typeof kitViews];
/** Цвет бейджа отгрузки: «У жителя» — итог (зелёный), «У застройщика» — в пути (синий). */
export const deliveryViews = { resident: 'positive', shipped: 'info', none: 'default' } as const;
/**
 * В теме SDDS Serv view «accent» зелёный, а view «info» у Badge нет: синий бейдж — view default
 * с токенами info (StatusBadge).
 */
export const INFO_BADGE = {
  customColor: 'var(--text-info)',
  customBackgroundColor: 'var(--surface-transparent-info)',
} as const;
/** Размер бейджей статуса — как основные бейджи таблиц (24 px, SDDS size m). */
export const STATUS_BADGE_SIZE = 'm';
/** Бейдж отгрузки строки реестра (resident/shipped) или проекции с ключом delivery. */
export const deliveryBadge = (row: Partial<Row> & { delivery?: string }) => ({
  key: 'delivery',
  text: row.deliveryLabel || '',
  view: deliveryViews[
    row.resident || row.delivery === 'resident'
      ? 'resident'
      : row.shipped || row.delivery === 'shipped'
        ? 'shipped'
        : 'none'
  ],
});
export const templateViews = {
  none: 'warning',
  applied: 'positive',
  decision: 'warning',
  rework: 'accent',
  replacement: 'accent',
  keep: 'default',
  frozen: 'default',
};
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
export const registryOrder = (a: { number?: unknown }, b: { number?: unknown }) =>
  collator.compare(String(a.number ?? '').trim(), String(b.number ?? '').trim());
export const familyOf = (row: Row, catalog: Template[] = []) =>
  row.templateFamily ||
  row.snapshot?.family ||
  catalog.find((t) => t.id === row.tpl)?.family ||
  row.tpl;
export function familyOptions(rows: Row[], templates: Template[]) {
  const found = new Map<string | null | undefined, string | undefined>();
  for (const t of templates.filter((t) => t.published !== false))
    if (t.name) found.set(t.family || t.id, t.name);
  for (const row of rows)
    if (row.tpl && !found.has(familyOf(row, templates)))
      found.set(familyOf(row, templates), row.templateLabel);
  return [...found]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => collator.compare(a.label as string, b.label as string));
}
export function templateCell(row: Row) {
  const state = templateStateOf(row),
    target = row.changeWork?.target;
  const version = row.version
    ? 'v' + row.version + (row.templateLayoutRevision ? '.' + row.templateLayoutRevision : '')
    : '';
  return {
    state,
    name:
      target?.name && row.templateLabel && target.name !== row.templateLabel
        ? row.templateLabel + ' → ' + target.name
        : row.templateLabel,
    version:
      target?.version &&
      target.version !== row.version &&
      ['replacement', 'rework'].includes(state.key)
        ? [version, 'v' + target.version].filter(Boolean).join(' → ')
        : version,
    note: [
      state.pendingVersion && 'Решение по v' + state.pendingVersion,
      state.continuation && 'Согласовано продолжение: v' + state.continuation,
      state.reason,
    ]
      .filter(Boolean)
      .join(' · '),
  };
}
/**
 * Бейджи статуса комплекта — одни и те же в реестре и в карточке квартиры.
 * Сервис: «<статус> + Сервис». Доработка: назначена — «Собран + Нужна доработка»,
 * в работе — «Доработка», на паузе — «Доработка · пауза».
 */
export function kitBadges(row: Row): Array<{ text: string; view: KitBadgeView; key: string }> {
  const kit = {
    key: 'kit',
    text: row.kitLabel || '',
    view: kitViews[row.kitKey as keyof typeof kitViews] || kitViews.ready,
  };
  const { type } = registryService(row);
  if (type === 'Сервис') return [kit, { key: 'type', text: 'Сервис', view: kitViews.service }];
  if (type !== 'Доработка') return [kit];
  if (row.reworkState === 'active')
    return [{ key: 'kit', text: 'Доработка', view: kitViews.rework }];
  if (row.reworkState === 'paused')
    return [{ key: 'kit', text: 'Доработка · пауза', view: kitViews.reworkPaused }];
  return [kit, { key: 'type', text: 'Нужна доработка', view: kitViews.reworkNeeded }];
}

export function registryService(row: Row, workers: Array<{ id: string; name: string }> = []) {
  const service = row.service || row.workCase?.kind === 'service';
  const rework =
    !service &&
    (row.rework ||
      row.manualReturnActive ||
      ['return', 'rework'].includes(row.workCase?.kind as string));
  const worker = service
    ? 'serviceWorkerId' in row
      ? row.serviceWorkerId
      : ((row.service as { worker?: string } | undefined)?.worker ??
        row.workCase?.workerId ??
        row.workCase?.worker)
    : row.worker;
  return {
    type: service ? 'Сервис' : rework ? 'Доработка' : '',
    worker,
    label:
      row.serviceLabel ||
      (rework
        ? [row.workCase?.workId, 'Доработка', row.workCase?.status].filter(Boolean).join(' · ')
        : ''),
    workerLabel: service
      ? row.serviceWorkerLabel ||
        (row.service as { workerLabel?: string } | undefined)?.workerLabel ||
        workers.find((p) => p.id === worker)?.name ||
        'Не назначен'
      : row.workerLabel,
  };
}

export function templateStateOf(row: Row): TemplateStateView {
  if (row.templateState && Object.hasOwn(templateStates, row.templateState.key)) {
    return row.templateState;
  }
  const valid = Boolean(row.tpl && row.version && row.templateLabel !== 'Не назначен');
  const key = !valid ? 'none' : row.resident ? 'frozen' : 'applied';
  return { key, label: templateStates[key] };
}

export function normalizeSearch(value: unknown) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('ru-RU')
    .replace(/ё/g, 'е')
    .replace(/[\p{P}\p{Z}\s]+/gu, ' ')
    .trim();
}

export function attentionReasons(row: Row) {
  const reasons: string[] = [];
  if (row.needsReassignment) reasons.push('Требует переназначения');
  const state = templateStateOf(row);
  if (['decision', 'rework', 'replacement'].includes(state.key)) {
    reasons.push(state.label);
  }
  for (const [key, failure] of Object.entries(row.workflow?.failures || {})) {
    reasons.push(`Не пройдена проверка ${key}: ${failure?.detail || 'Нет описания'}`);
  }
  // Настоящие провалы этапов: канал прибора на «Устройствах» и строка «Проверки комплекта».
  // Это причины внимания, а не блокировка: наладчик продолжает работу, чтобы их устранить.
  for (const [key, failure] of Object.entries(row.deviceFailures || {})) {
    const [code, channel] = key.split('~');
    const where = channel ? `${code} · канал ${channel}` : code;
    reasons.push(`Не пройдена проверка ${where}: ${failure?.observed || 'Нет описания'}`);
  }
  for (const [key, failure] of Object.entries(row.finalChecks?.results?.failures || {})) {
    reasons.push(`Не пройдена проверка комплекта ${key}: ${failure?.detail || 'Нет описания'}`);
  }
  return reasons;
}

/** Готовые причины из DTO реестра (сервер видит сырые провалы) или расчёт по строке. */
const rowAttention = (row: Row) =>
  Array.isArray(row.attentionReasons) ? row.attentionReasons : attentionReasons(row);

export function filterRegistryRows(
  rows: Row[],
  {
    query = '',
    status = 'all',
    tpl = 'all',
    worker = 'all',
    templateState = 'all',
    templates = [],
    serviceTab = false,
    searchExtra = () => '',
  }: {
    query?: string;
    status?: string;
    tpl?: string;
    worker?: string;
    templateState?: string;
    templates?: Template[];
    serviceTab?: boolean;
    searchExtra?: (row: Row) => unknown;
  } = {},
) {
  const needle = normalizeSearch(query);
  return rows.filter((row) => {
    const state = templateStateOf(row);
    const text = normalizeSearch(
      [
        row.number,
        row.floor,
        apartmentMeta(row),
        row.section,
        row.additional,
        row.externalId,
        row.templateLabel,
        templateCell(row).version,
        templateCell(row).note,
        row.version && `v${row.version}`,
        state.label,
        row.workerLabel,
        ...kitBadges(row).map((badge) => badge.text),
        row.deliveryLabel,
        row.service ? 'Сервис' : '',
        serviceTab ? registryService(row).label : '',
        serviceTab ? registryService(row).workerLabel : '',
        row.rework || row.manualReturnActive ? 'Доработка' : '',
        ...rowAttention(row),
        searchExtra(row),
      ].join(' '),
    );
    // Внешний реестр (dev/manager): готовое серверное значение фильтра (kitFilter).
    const statusMatches =
      status === 'all' ||
      (row.kitFilter !== undefined
        ? status === row.kitFilter
        : status === row.kitKey ||
          (status === 'service' && Boolean(row.service || row.rework || row.manualReturnActive)) ||
          (status === 'reassign' && row.needsReassignment) ||
          (status === 'attention' && rowAttention(row).length > 0));
    const assignedWorker =
      row.service && typeof row.service === 'object'
        ? row.service.worker
        : row.workCase?.kind === 'service'
          ? (row.workCase.workerId ?? row.workCase.worker)
          : row.worker;
    return (
      text.includes(needle) &&
      statusMatches &&
      (tpl === 'all' ||
        (tpl === 'none' ? state.key === 'none' : tpl === familyOf(row, templates))) &&
      (worker === 'all' ||
        (worker === 'none'
          ? !('serviceWorkerId' in row ? row.serviceWorkerId : assignedWorker)
          : worker === ('serviceWorkerId' in row ? row.serviceWorkerId : assignedWorker))) &&
      (templateState === 'all' || templateState === state.key)
    );
  });
}

// Значение из onChange SDDS Select для фильтров реестра. Повторный клик по уже выбранному
// пункту в SDDS (mode="default") присылает '' — «снять выбор»; в v8.12 у <select> так
// нельзя, выбранное значение остаётся. Принимаем только значение из списка вариантов,
// иначе undefined (значение фильтра не меняется).
export function pickedOption(args: unknown[], options: Array<{ value: unknown }>) {
  const value = args.find((item) => typeof item === 'string');
  return options.some((option) => option.value === value) ? value : undefined;
}

// Сведение двух серверных проекций одного scope (реестр и обзор приглашений) после UC-20 и
// действий соседнего окна. Архивный статус берётся из перечитанного ответа сервера, не
// угадывается. sharedLedger — подтверждённый общий счётчик: в демо getRegistry().revision и
// getInvitationOverview().revision — один state.revision ЛК, и отстающую проекцию определяем
// сравнением. Без такой гарантии (HTTP) числа разных endpoints не сравниваются: реестр
// перечитывается по событию — ревизия обзора изменилась с прошлого наблюдения.
// seen хранит, для какой ревизии перечитывание уже запрошено, — повтора для той же цели нет,
// и расхождение, которое чтение не устраняет, не превращается в цикл запросов.
export function projectionLag(
  registryRevision: unknown,
  overviewRevision: unknown,
  seen: { overviewSeen?: unknown; registry?: unknown; overview?: unknown } = {},
  sharedLedger?: boolean,
) {
  const safe = Number.isSafeInteger;
  if (!safe(overviewRevision)) return null;
  const overview = overviewRevision as number;
  if (!sharedLedger) {
    return safe(seen.overviewSeen) && overview !== seen.overviewSeen ? 'registry' : null;
  }
  if (!safe(registryRevision)) return null;
  const registry = registryRevision as number;
  if (overview > registry && seen.registry !== overview) {
    return 'registry';
  }
  if (registry > overview && seen.overview !== registry) {
    return 'overview';
  }
  return null;
}
