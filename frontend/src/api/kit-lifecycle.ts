import type {
  CabinetState,
  KitStatus,
  Row,
  SaveOptions,
  ServiceRequest,
  KeyValueStorage,
} from '../types/domain.ts';
import { collectWorkRecords } from '../archive/work-records.ts';
// В схеме 3 у квартиры хранится только kitStatus. Поля старого DTO являются
// проекцией для существующих экранов и обработчиков команд, а не полями хранилища.
export const kitStatuses = Object.freeze({
  K1: 'Не готов к сборке',
  K2: 'Не начат',
  K3: 'В работе',
  K4: 'Приостановлен',
  K5: 'Собран',
  K9: 'Отгружен',
  // Р-131: сервис – «Вернуть в работу» отгруженного комплекта; К10/К11 (заявки) исключены.
  K12: 'Сервис – в работе',
  K13: 'Сервис – приостановлен',
  K14: 'Передан жителю',
});

const edges: Record<KitStatus, KitStatus[]> = {
  K1: ['K2'],
  K2: ['K1', 'K3'],
  K3: ['K2', 'K4', 'K5'],
  K4: ['K2', 'K3'],
  // Р-130: «Вернуть в работу» – К5 → К3 на выбранном этапе. Номера К6–К8 (доработка) исключены.
  K5: ['K3', 'K9'],
  K9: ['K12', 'K14'],
  K12: ['K9', 'K13'],
  K13: ['K12'],
  K14: [],
};
export const mayTransition = (from: string, to: string) =>
  Object.hasOwn(edges, from) && (from === to || edges[from as KitStatus].includes(to as KitStatus));
const oldFields: string[] = [
  'started',
  'paused',
  'sealed',
  'rework',
  'shipped',
  'service',
  'resident',
];
const invalid = (message: string, reason?: string): never => {
  throw Object.assign(new Error(message), { code: 'INVALID_KIT_STATUS', reason });
};

// Данные заявки и возврата сохраняются отдельно: это история работ, а не дополнительные
// статусы комплекта. При старом формате/записи команды они уточняют вид перехода.
export function statusAfterCommand(row: Row, services: ServiceRequest[] = []): KitStatus {
  if (row.resident) return 'K14';
  if (row.shipped) {
    const active = services.find((s) => s.apt === row.id && s.status === 'Работы начаты');
    // Завершённый сервис снимает флаг и зеркало: устаревший kitStatus К12/К13 не держит сервис.
    if (!active && !row.service && row.workCase?.kind !== 'service') return 'K9';
    const state =
      active?.status ||
      (row.workCase?.kind === 'service' ? row.workCase.status : '') ||
      ({ K12: 'В работе', K13: 'В работе' } as Record<string, string>)[row.kitStatus as string];
    if (state === 'Работы начаты' || state === 'В работе') return row.paused ? 'K13' : 'K12';
    return 'K9';
  }
  if (row.sealed) return 'K5';
  if (row.paused) return 'K4';
  if (row.started) return 'K3';
  return row.tpl ? 'K2' : 'K1';
}

/** Признаки старого DTO, выводимые из kitStatus. */
export interface KitFlags {
  started: boolean;
  paused?: boolean;
  sealed?: boolean;
  shipped?: boolean;
  service?: boolean;
  resident?: boolean;
}

/** Минимум полей строки, нужный для проекции признаков. */
type KitRowInput = Pick<Row, 'kitStatus'>;

export function projectKitFlags<R extends KitRowInput>(row: R): R & KitFlags {
  const { kitStatus } = row;
  if (!Object.hasOwn(kitStatuses, kitStatus as PropertyKey))
    invalid('Неизвестный статус комплекта');
  const k = kitStatus as string;
  const flags: KitFlags = { started: false };
  if (['K3', 'K4', 'K12', 'K13'].includes(k)) flags.started = true;
  if (flags.started) flags.paused = ['K4', 'K13'].includes(k);
  if (['K12', 'K13'].includes(k)) flags.sealed = false;
  if (['K5', 'K9', 'K14'].includes(k)) flags.sealed = true;
  if (['K9', 'K12', 'K13', 'K14'].includes(k)) flags.shipped = true;
  if (['K12', 'K13'].includes(k)) flags.service = true;
  if (k === 'K14') flags.resident = true;
  return { ...row, ...flags };
}

// Р-129: статуса «Приостановлен – долго» (K4d) нет. Сохранённая раньше K4d – обычная пауза K4
// с той же причиной; старое поле начала паузы для срока больше не хранится.
export function legacyLongPause(row: Row): Row {
  const legacy = row as Row & { pauseStartedAt?: unknown };
  if ((row.kitStatus as string) !== 'K4d' && !Object.hasOwn(legacy, 'pauseStartedAt')) return row;
  const next = { ...legacy } as Row & { pauseStartedAt?: unknown };
  delete next.pauseStartedAt;
  if ((row.kitStatus as string) === 'K4d') next.kitStatus = 'K4';
  return next;
}

const LEGACY_REWORK = ['K6', 'K7', 'K8'];

/**
 * Р-130: доработки нет. Комплект, сохранённый в доработке (К6–К8 или старые признаки
 * rework / returnToWork / workCase 'rework'), читается как К3 «В работе» на этапе «Упаковка»
 * без сброса демо: пломба и фото аннулированы, итоговые проверки сохранены. Работа по версии
 * отбрасывается отдельно (legacyVersionWork, Р-133).
 */
export function legacyRework(row: Row): Row {
  const legacy = row as Row & Record<string, unknown>;
  const stored = LEGACY_REWORK.includes(row.kitStatus as string);
  const flagged =
    !row.shipped &&
    !LEGACY_SHIPPED.includes(row.kitStatus as string) &&
    (legacy.rework === true ||
      (legacy.returnToWork as { status?: string } | undefined)?.status === 'Активен' ||
      (legacy.workCase as { kind?: string } | undefined)?.kind === 'rework');
  const leftovers = ['returnToWork', 'returnHistory', 'rework'].filter((k) =>
    Object.hasOwn(legacy, k),
  );
  if (!stored && !flagged && !leftovers.length) return row;
  const next = { ...legacy } as Row & Record<string, unknown>;
  // Закрытые эпизоды доработки – не история комплекта (Р-130): не хранятся и не показываются.
  for (const k of leftovers) delete next[k];
  if (!stored && !flagged) return next;
  const work = legacy.workCase as { kind?: string; workId?: string } | undefined;
  if (work?.kind === 'rework') delete next.workCase;
  delete next.returnToWork;
  delete next.rework;
  delete next.packing;
  next.phase = 'packing';
  // Схема 3 хранит только статус; в схеме 2 (и в её проекции со статусом) – ещё и признаки.
  if (Object.hasOwn(next, 'kitStatus')) next.kitStatus = 'K3';
  if (!stored || oldFields.some((key) => Object.hasOwn(next, key)))
    Object.assign(next, { started: true, paused: false, sealed: false });
  return next;
}
const LEGACY_SHIPPED = ['K9', 'K10', 'K11', 'K12', 'K13', 'K14'];
const LEGACY_REQUEST = ['K10', 'K11'];

/** Р-131: заявок сервиса нет. Сохранённые К10/К11 читаются как К9 «Отгружен». */
export function legacyServiceRequest(row: Row): Row {
  if (!LEGACY_REQUEST.includes(row.kitStatus as string)) return row;
  const next = { ...row, kitStatus: 'K9' as KitStatus };
  if (next.workCase?.kind === 'service') delete next.workCase;
  return next;
}

/** Чтение старых сохранений: долгая пауза (Р-129), доработка (Р-130), заявки сервиса (Р-131). */
const VERSION_WORK_FIELDS = [
  'changeWork',
  'versionDecisions',
  'targetTpl',
  'templateDecision',
  'templateReason',
  'layoutNote',
  'layoutPending',
  'layoutBehind',
];

/**
 * Р-133: решений по версии и работ по обновлению нет – начатый комплект остаётся на своей
 * версии. Сохранённые раньше признаки решения, работы по изменению и редакции размещения
 * отбрасываются при чтении без сброса демо; снимок и версия квартиры не меняются.
 */
export function legacyVersionWork(row: Row): Row {
  const legacy = row as Row & Record<string, unknown>;
  const work = legacy.workCase as { kind?: string } | undefined;
  const stale = work && work.kind !== 'service';
  const snapshot = legacy.snapshot as Record<string, unknown> | null | undefined;
  const behind = Boolean(snapshot && Object.hasOwn(snapshot, 'layoutBehind'));
  if (!stale && !behind && !VERSION_WORK_FIELDS.some((key) => Object.hasOwn(legacy, key)))
    return row;
  const next = { ...legacy } as Row & Record<string, unknown>;
  for (const key of VERSION_WORK_FIELDS) delete next[key];
  if (stale) delete next.workCase;
  if (behind) {
    const copy = { ...snapshot };
    delete copy.layoutBehind;
    next.snapshot = copy as Row['snapshot'];
  }
  return next;
}

export const legacyKitRow = (row: Row) =>
  legacyVersionWork(legacyServiceRequest(legacyRework(legacyLongPause(row))));

export function unpackStoredKitState(state: CabinetState) {
  if (state?.schema !== 3) return state;
  return {
    ...state,
    schema: 2,
    rows: state.rows.map((stored) => {
      const row = legacyKitRow(stored);
      if (oldFields.some((key) => Object.hasOwn(row, key)))
        invalid('Одновременно заданы статус и старые признаки');
      const view = projectKitFlags(row);
      requireKitWorker(row, row.kitStatus as string);
      return view;
    }),
  };
}

export function validKitWorker(row: Row, status: string) {
  return (
    ['K1', 'K2'].includes(status) || Boolean(typeof row.worker === 'string' && row.worker.trim())
  );
}

function requireKitWorker(row: Row, status: string) {
  if (!validKitWorker(row, status))
    invalid('Для этого статуса необходим наладчик', 'KIT_OWNER_REQUIRED');
}

function storedKitRow(row: Row, kitStatus: KitStatus | undefined) {
  const stored: Row = { ...row, kitStatus };
  for (const key of oldFields) delete stored[key as keyof Row];
  return stored;
}

// Родительский статус берётся из предыдущей записи хранилища, не из тела запроса.
export function packKitState(state: CabinetState, previous: CabinetState | null) {
  const before = new Map(previous?.rows.map((row) => [row.id, row]) || []);
  const rows = state.rows.map((row) => {
    const old = before.get(row.id);
    const prior =
      old &&
      (previous!.schema === 3
        ? legacyKitRow(old).kitStatus
        : statusAfterCommand(old, previous!.services));
    if (previous?.schema === 3 && row.kitStatus && prior && row.kitStatus !== prior)
      invalid('Прямая запись статуса комплекта запрещена');
    const kitStatus = statusAfterCommand(row, state.services);
    const stored = storedKitRow(row, kitStatus);
    // Новая/изменённая строка проверяется независимо от соседей. Сравнение требуется
    // лишь для строки без исполнителя; операции над сервисом могут менять статус косвенно.
    if (
      !validKitWorker(row, kitStatus) &&
      (!old || JSON.stringify(storedKitRow(old, prior)) !== JSON.stringify(stored))
    )
      requireKitWorker(row, kitStatus);
    if (previous && !prior && !['K1', 'K2'].includes(kitStatus))
      invalid('Начальный статус новой квартиры недопустим');
    if (prior && !mayTransition(prior, kitStatus))
      invalid(`Переход статуса комплекта ${prior} → ${kitStatus} запрещён`);
    return stored;
  });
  return { ...state, schema: 3, rows };
}

export function storeKitState(
  storage: KeyValueStorage,
  key: string,
  state: CabinetState,
  { replace = false }: SaveOptions = {},
) {
  const previous = !replace && storage.getItem(key);
  const prior = previous ? (JSON.parse(previous) as CabinetState) : null;
  const next = packKitState(state, prior);
  const records = collectWorkRecords(
    state,
    // workArchive сохраняется только этой функцией (записи WorkRecord).
    prior?.workArchive as Parameters<typeof collectWorkRecords>[1],
  );
  if (records.length) next.workArchive = records;
  storage.setItem(key, JSON.stringify(next));
}
