import type { ApiErrorClass, CabinetState, Role, Row, Session } from '../types/domain.ts';
import { ROLE_LABELS } from '../users_object/access-matrix.ts';
import { serviceStatusLabel } from '../shipments_service/service-status.ts';

export const workArchiveRoles: string[] = ['admin', 'rp', 'engineer', 'dev'];
export const workColumns = {
  id: 'Запись',
  objectName: 'Объект',
  number: 'Квартира',
  mode: 'Тип',
  status: 'Статус',
  author: 'Инициатор',
  roleName: 'Роль инициатора',
  organization: 'Организация',
  at: 'Дата перевода',
  basis: 'Основание',
  place: 'Место проведения',
  decision: 'Решение второй стороны',
  workers: 'Исполнители и смены',
  currentWorker: 'Исполнитель',
  versions: 'Решения по версии',
  started: 'Начало',
  finished: 'Завершение',
  pauses: 'Паузы и длительность',
  workList: 'Фактический объём',
  types: 'Вид работ',
  outcome: 'Итог',
};
/** Итог открытой работы; любой другой итог означает, что работа завершена. */
export const OPEN_WORK = 'Открыта';
const reworkLabels: Record<string, string> = { Завершён: 'Завершена', Отозвано: 'Отозвана' };
// Статус работы так, как его показывает карточка квартиры: заявка – serviceStatusLabel, доработка –
// «Назначена / В работе / Пауза» (getManualReturn). Закрытая запись хранит последний статус.
function statusOf(e: WorkEpisode, row: Row, service: boolean) {
  const status = e.status || '';
  if (service) return serviceStatusLabel(status, Boolean(row.paused));
  if (status !== 'Активен') return reworkLabels[status] || status;
  return !e.startedAt ? 'Назначена' : row.paused ? 'Пауза' : 'В работе';
}
export const isWorkClosed = (r: Pick<WorkRecord, 'outcome'>) => r.outcome !== OPEN_WORK;
const outcomes: Record<string, string> = {
  Завершён: 'Выполнена',
  Завершена: 'Выполнена',
  Закрыто: 'Выполнена',
  Отменена: 'Отменена',
  Отозвана: 'Отозвана',
  Отозвано: 'Отозвана',
  Отклонена: 'Отклонена',
};
const asText = (value: unknown) => (value == null ? '' : String(value));
const line = (...pieces: unknown[]) => pieces.filter(Boolean).join(' · ');
const keyOf = (r: { objectId?: unknown; rowId?: unknown; mode?: unknown; id?: unknown }) =>
  JSON.stringify([r.objectId, r.rowId, r.mode, r.id]);

/** Запись архива работ: все колонки workColumns плюс objectId и rowId, значения – строки. */
export type WorkRecord = { objectId: string; rowId: string } & Record<
  keyof typeof workColumns,
  string
>;

/** Эпизод возврата в работу или сервисной заявки: поля, которые читает архив. */
interface WorkEpisode {
  id?: string;
  by?: string;
  byRole?: Role;
  byName?: string;
  status?: string;
  at?: string;
  completedAt?: string;
  finishedAt?: string;
  withdrawnAt?: string;
  startedAt?: string;
  decision?: { at?: string; result?: string; by?: string; byName?: string; comment?: string };
  initialWorker?: string | null;
  worker?: string | null;
  workerChanges?: Array<{ at?: string; from?: string; to?: string; by?: string }>;
  origin?: string;
  organization?: string;
  problem?: string;
  basis?: string;
  place?: string;
  pauses?: Array<{ at: string; until?: string; reason?: string; by?: string }>;
  completion?: string;
  workList?: string;
  workTypes?: string[];
  byTemplate?: boolean;
}

// One entry per episode. A terminal snapshot is never reconstructed from a later apartment,
// assignment or user profile. Existing stores are projected without a write on first read.
export function collectWorkRecords(state: CabinetState, previous: WorkRecord[] = []): WorkRecord[] {
  const records = new Map(previous.map((r) => [keyOf(r), r]));
  const person = (id: string | null | undefined) => state.people?.find((p) => p.id === id);
  const name = (id: string | null | undefined) => person(id)?.name || id || '';
  function upsert(row: Row, e: WorkEpisode, service: boolean) {
    if (!e?.id) return;
    const scope = {
      objectId: row.obj,
      rowId: row.id,
      mode: service ? 'Сервис' : 'Доработка',
      id: e.id,
    };
    const key = keyOf(scope),
      prior = records.get(key);
    if (prior && isWorkClosed(prior)) {
      // Записи до появления столбца «Статус»: статус берётся из того же эпизода, факты не меняются.
      if (prior.status === undefined)
        records.set(key, { ...prior, status: statusOf(e, row, service) });
      return;
    }
    const author = person(e.by);
    const role = e.byRole || author?.roles?.[0];
    const result = outcomes[e.status as string] || OPEN_WORK;
    const finished =
      e.completedAt ||
      e.finishedAt ||
      e.withdrawnAt ||
      (result === 'Отклонена' ? e.decision?.at : '') ||
      '';
    const decisions = (row.versionDecisions || []).filter((v) => v.episodeId === e.id);
    const firstWorker = Object.hasOwn(e, 'initialWorker') ? e.initialWorker : e.worker;
    const workers = [
      firstWorker && line(e.at, name(firstWorker)),
      ...(e.workerChanges || []).map((h) =>
        line(h.at, name(h.from) || 'Не назначен', '→', name(h.to) || 'Не назначен', name(h.by)),
      ),
    ]
      .filter(Boolean)
      .join('\n');
    const object = state.objects?.find((o) => o.id === row.obj);
    const side =
      e.origin || (role ? (['dev', 'manager'].includes(role) ? 'Застройщик' : 'Интегратор') : '');
    const org =
      e.organization ||
      author?.organization ||
      (side === 'Застройщик'
        ? object?.customer
        : side === 'Интегратор'
          ? object?.integrator
          : '') ||
      side;
    records.set(key, {
      ...scope,
      objectName:
        prior?.objectName || state.objects?.find((o) => o.id === row.obj)?.name || row.obj,
      number: prior?.number || asText(row.number),
      author: prior?.author || e.byName || name(e.by),
      roleName: prior?.roleName || ROLE_LABELS[role as Role] || '',
      organization: prior?.organization || org,
      at: e.at || '',
      status: statusOf(e, row, service),
      basis: e.problem || e.basis || '',
      place: e.place || '',
      decision: e.decision
        ? line(
            e.decision.result,
            e.decision.byName || name(e.decision.by),
            e.decision.at,
            e.decision.comment,
          )
        : '',
      workers,
      currentWorker: name(e.workerChanges?.at(-1)?.to || e.worker || firstWorker),
      versions: decisions
        .map((v) =>
          line(
            v.fromVersion ? 'До: v' + v.fromVersion : '',
            'Предложена: v' + v.version,
            v.choice === 'apply'
              ? 'После: v' + v.version
              : v.fromVersion
                ? 'После: v' + v.fromVersion
                : '',
            v.choice === 'keep' ? 'Оставлена текущая' : 'Применена',
            name(v.by),
            v.at,
            v.reason,
          ),
        )
        .join('\n'),
      started: e.startedAt || '',
      finished,
      pauses: (e.pauses || [])
        .map((p) => {
          const ms = Date.parse(p.until || finished) - Date.parse(p.at);
          return line(
            p.at,
            p.until || finished || 'Продолжается',
            Number.isFinite(ms) ? Math.max(0, Math.round(ms / 60000)) + ' мин' : '',
            p.reason,
            name(p.by),
          );
        })
        .join('\n'),
      workList: e.completion || e.workList || '',
      types: (e.workTypes || (e.byTemplate ? ['По шаблону'] : [])).join(', '),
      outcome: result,
    });
  }
  for (const row of state.rows) {
    for (const r of row.returnHistory || []) upsert(row, r as WorkEpisode, false);
    if (row.returnToWork) upsert(row, row.returnToWork as WorkEpisode, false);
  }
  for (const s of state.services || []) {
    if (s.kind !== 'request') continue;
    const row = state.rows.find((r) => r.id === s.apt);
    if (row) upsert(row, s as WorkEpisode, true);
  }
  // Закрытые записи без эпизода в состоянии и без статуса (сохранены до столбца) – по итогу.
  return [...records.values()].map((r) =>
    r.status === undefined ? { ...r, status: r.outcome } : r,
  );
}

export function workArchiveView(
  state: CabinetState,
  session: Session,
  objectId: string,
  rowId: string | undefined,
  ApiError: ApiErrorClass,
) {
  if (!workArchiveRoles.includes(session.role) || !session.objectIds.includes(objectId))
    throw new ApiError('FORBIDDEN', 'Нет доступа к архиву работ');
  const permitted = state.rows.filter(
    (r) => r.obj === objectId && (session.role !== 'dev' || r.shipped || r.resident),
  );
  const ids = new Set(permitted.map((r) => r.id));
  if (rowId !== undefined && !ids.has(rowId))
    throw new ApiError('NOT_FOUND', 'Квартира недоступна');
  const records = collectWorkRecords(state, state.workArchive as WorkRecord[] | undefined)
    .filter(
      (r) =>
        r.objectId === objectId &&
        ids.has(r.rowId) &&
        (!rowId || r.rowId === rowId) &&
        (session.role !== 'dev' || r.mode === 'Сервис'),
    )
    .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
  return { objectId, rowId: rowId ?? null, actorId: session.actorId, role: session.role, records };
}

export function archiveResponseMatches(
  dto: Record<string, unknown> | null | undefined,
  input: { objectId?: string; rowId?: string | null },
  session: Pick<Session, 'role' | 'actorId'>,
) {
  if (
    !dto ||
    Object.keys(dto).sort().join() !== 'actorId,objectId,records,role,rowId' ||
    !workArchiveRoles.includes(session.role) ||
    dto.role !== session.role ||
    dto.actorId !== session.actorId ||
    !input.objectId ||
    dto.objectId !== input.objectId ||
    dto.rowId !== (input.rowId ?? null) ||
    !Array.isArray(dto.records)
  )
    return false;
  const keys = ['objectId', 'rowId', ...Object.keys(workColumns)];
  const seen = new Set<string>();
  return (dto.records as Array<Record<string, unknown> | null>).every((r) => {
    if (
      !r ||
      Object.keys(r).length !== keys.length ||
      !keys.every((k) => typeof r[k] === 'string') ||
      r.objectId !== dto.objectId ||
      !r.rowId ||
      !r.id ||
      (dto.rowId && dto.rowId !== r.rowId) ||
      !['Доработка', 'Сервис'].includes(r.mode as string) ||
      (dto.role === 'dev' && r.mode !== 'Сервис') ||
      seen.has(keyOf(r))
    )
      return false;
    seen.add(keyOf(r));
    return true;
  });
}

/** Фильтр архива работ (поля пустые – без ограничения). */
export interface WorkRecordFilter {
  from?: string;
  to?: string;
  mode?: string;
  author?: string;
  outcome?: string;
  status?: string;
}

export function filterWorkRecords(records: WorkRecord[], f: WorkRecordFilter) {
  return records.filter(
    (r) =>
      (!f.from || r.at.slice(0, 10) >= f.from) &&
      (!f.to || (r.at && r.at.slice(0, 10) <= f.to)) &&
      (['mode', 'author', 'outcome', 'status'] as const).every((k) => !f[k] || f[k] === r[k]),
  );
}
