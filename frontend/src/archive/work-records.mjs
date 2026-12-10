import { ROLE_LABELS } from '../users_object/access-matrix.mjs';

export const workArchiveRoles = ['admin', 'rp', 'engineer', 'dev'];
export const workColumns = {
  id: 'Запись',
  objectName: 'Объект',
  number: 'Квартира',
  mode: 'Режим',
  author: 'Инициатор',
  roleName: 'Роль инициатора',
  organization: 'Организация',
  at: 'Дата перевода',
  basis: 'Обоснование',
  place: 'Место',
  decision: 'Решение второй стороны',
  workers: 'Исполнители и смены',
  currentWorker: 'Исполнитель',
  versions: 'Решения по версии',
  started: 'Начало',
  finished: 'Завершение',
  pauses: 'Паузы и длительность',
  workList: 'Выполненные работы',
  types: 'Вид работ',
  outcome: 'Итог',
};
const outcomes = {
  Завершён: 'Выполнена',
  Завершена: 'Выполнена',
  Закрыто: 'Выполнена',
  Отменена: 'Отменена',
  Отозвана: 'Отозвана',
  Отозвано: 'Отозвана',
  Отклонена: 'Отклонена',
};
const asText = (value) => (value == null ? '' : String(value));
const line = (...pieces) => pieces.filter(Boolean).join(' · ');
const keyOf = (r) => JSON.stringify([r.objectId, r.rowId, r.mode, r.id]);

// One entry per episode. A terminal snapshot is never reconstructed from a later apartment,
// assignment or user profile. Existing stores are projected without a write on first read.
export function collectWorkRecords(state, previous = []) {
  const records = new Map(previous.map((r) => [keyOf(r), r]));
  const person = (id) => state.people?.find((p) => p.id === id);
  const name = (id) => person(id)?.name || id || '';
  function upsert(row, e, service) {
    if (!e?.id) return;
    const scope = {
      objectId: row.obj,
      rowId: row.id,
      mode: service ? 'Сервис' : 'Доработка',
      id: e.id,
    };
    const key = keyOf(scope),
      prior = records.get(key);
    if (prior && prior.outcome !== 'Открыта') return;
    const author = person(e.by);
    const role = e.byRole || author?.roles?.[0];
    const result = outcomes[e.status] || 'Открыта';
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
      roleName: prior?.roleName || ROLE_LABELS[role] || '',
      organization: prior?.organization || org,
      at: e.at || '',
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
    for (const r of row.returnHistory || []) upsert(row, r, false);
    if (row.returnToWork) upsert(row, row.returnToWork, false);
  }
  for (const s of state.services || []) {
    if (s.kind !== 'request') continue;
    const row = state.rows.find((r) => r.id === s.apt);
    if (row) upsert(row, s, true);
  }
  return [...records.values()];
}

export function workArchiveView(state, session, objectId, rowId, ApiError) {
  if (!workArchiveRoles.includes(session.role) || !session.objectIds.includes(objectId))
    throw new ApiError('FORBIDDEN', 'Нет доступа к архиву работ');
  const permitted = state.rows.filter(
    (r) => r.obj === objectId && (session.role !== 'dev' || r.shipped || r.resident),
  );
  const ids = new Set(permitted.map((r) => r.id));
  if (rowId !== undefined && !ids.has(rowId))
    throw new ApiError('NOT_FOUND', 'Квартира недоступна');
  const records = collectWorkRecords(state, state.workArchive)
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

export function archiveResponseMatches(dto, input, session) {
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
  const seen = new Set();
  return dto.records.every((r) => {
    if (
      !r ||
      Object.keys(r).length !== keys.length ||
      !keys.every((k) => typeof r[k] === 'string') ||
      r.objectId !== dto.objectId ||
      !r.rowId ||
      !r.id ||
      (dto.rowId && dto.rowId !== r.rowId) ||
      !['Доработка', 'Сервис'].includes(r.mode) ||
      (dto.role === 'dev' && r.mode !== 'Сервис') ||
      seen.has(keyOf(r))
    )
      return false;
    seen.add(keyOf(r));
    return true;
  });
}

export function filterWorkRecords(records, f) {
  return records.filter(
    (r) =>
      (!f.from || r.at.slice(0, 10) >= f.from) &&
      (!f.to || (r.at && r.at.slice(0, 10) <= f.to)) &&
      ['mode', 'author', 'outcome'].every((k) => !f[k] || f[k] === r[k]) &&
      (!f.types || r.types.split(', ').includes(f.types)),
  );
}
