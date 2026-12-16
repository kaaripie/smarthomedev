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
  K6: 'Доработка – назначена',
  K7: 'Доработка – в работе',
  K8: 'Доработка – пауза',
  K9: 'Отгружен',
  K10: 'Сервис – создана',
  K11: 'Сервис – одобрена',
  K12: 'Сервис – исполняется',
  K13: 'Сервис – пауза',
  K14: 'Передан жителю',
});

const edges: Record<KitStatus, KitStatus[]> = {
  K1: ['K2'],
  K2: ['K1', 'K3'],
  K3: ['K2', 'K4', 'K5'],
  K4: ['K2', 'K3'],
  K5: ['K6', 'K9'],
  K6: ['K5', 'K7'],
  K7: ['K8', 'K5'],
  K8: ['K7'],
  K9: ['K10', 'K14'],
  K10: ['K9', 'K11'],
  K11: ['K12'],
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
    const active = services.find(
      (s) =>
        s.apt === row.id &&
        ['На подтверждении', 'Подтверждена', 'Работы начаты'].includes(s.status),
    );
    if (!active && !row.service && row.workCase?.kind !== 'service') return 'K9';
    const state =
      active?.status ||
      row.workCase?.status ||
      ({ K11: 'Подтверждена', K12: 'В работе', K13: 'В работе' } as Record<string, string>)[
        row.kitStatus as string
      ];
    if (state === 'Работы начаты' || state === 'В работе') return row.paused ? 'K13' : 'K12';
    return state === 'Подтверждена' ? 'K11' : 'K10';
  }
  if (row.rework || row.workCase?.kind === 'rework' || row.returnToWork?.status === 'Активен') {
    if (row.changeWork?.status === 'Применена' && !row.assemblyStart && !row.paused) return 'K7';
    if (
      !row.started ||
      (row.paused &&
        !['K7', 'K8'].includes(row.kitStatus as string) &&
        !row.returnToWork?.startedAt &&
        !row.changeWork?.physicalStarted &&
        row.workCase?.status !== 'В работе')
    )
      return 'K6';
    return row.paused ? 'K8' : 'K7';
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
  rework?: boolean;
  shipped?: boolean;
  service?: boolean;
  resident?: boolean;
}

/** Минимум полей строки, нужный для проекции признаков. */
type KitRowInput = Pick<
  Row,
  'kitStatus' | 'returnToWork' | 'changeWork' | 'assemblyStart' | 'packing'
>;

export function projectKitFlags<R extends KitRowInput>(row: R): R & KitFlags {
  const { kitStatus } = row;
  if (!Object.hasOwn(kitStatuses, kitStatus as PropertyKey))
    invalid('Неизвестный статус комплекта');
  const k = kitStatus as string;
  const flags: KitFlags = { started: false };
  if (['K3', 'K4', 'K7', 'K8', 'K12', 'K13'].includes(k)) flags.started = true;
  if (k === 'K6') flags.started = Boolean(row.returnToWork?.status === 'Активен' || row.changeWork);
  if (k === 'K7' && row.changeWork?.status === 'Применена' && !row.assemblyStart)
    flags.started = false;
  if (flags.started) flags.paused = ['K4', 'K6', 'K8', 'K13'].includes(k);
  if (['K6', 'K7', 'K8', 'K12', 'K13'].includes(k)) flags.sealed = false;
  if (
    k === 'K6' &&
    row.returnToWork?.kind === 'manual' &&
    row.packing?.done &&
    !row.returnToWork.startedAt
  )
    flags.sealed = true;
  if (['K5', 'K9', 'K10', 'K11', 'K14'].includes(k)) flags.sealed = true;
  // Ручной возврат проходит через обычную упаковку, без отдельной работы по изменению.
  if (['K6', 'K7', 'K8'].includes(k) && row.returnToWork?.kind !== 'manual') flags.rework = true;
  if (['K9', 'K10', 'K11', 'K12', 'K13', 'K14'].includes(k)) flags.shipped = true;
  if (['K10', 'K11', 'K12', 'K13'].includes(k)) flags.service = true;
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

export function unpackStoredKitState(state: CabinetState) {
  if (state?.schema !== 3) return state;
  return {
    ...state,
    schema: 2,
    rows: state.rows.map((stored) => {
      const row = legacyLongPause(stored);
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
      old && (previous!.schema === 3 ? old.kitStatus : statusAfterCommand(old, previous!.services));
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
