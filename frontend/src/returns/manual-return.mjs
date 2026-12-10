import { safePointReason } from '../api/pairing-pause.mjs';
import { shipmentBlockerCode } from '../shipments_service/shipment-rules.mjs';
import { side } from '../users_object/rules.mjs';

const active = (r) => r?.kind === 'manual' && r.status === 'Активен';
const manager = (p) => side(p) === 'integrator' && p.roles.some((r) => ['admin', 'rp'].includes(r));
export function returnEligible(state, row, person, proven) {
  if (
    !person.active ||
    !manager(person) ||
    !row.readySnapshot ||
    row.readySnapshot.objectId !== row.obj ||
    row.readySnapshot.rowId !== row.id ||
    safePointReason(state, row) ||
    Object.keys(row.workflow?.failures || {}).length ||
    Object.keys(row.finalChecks?.results?.failures || {}).length ||
    shipmentBlockerCode(row, {
      objectId: row.obj,
      templates: state.templates,
      services: state.services,
    })
  )
    return false;
  return proven(state, row) === true;
}

// Only bind to the real wizard's finalisation predicate. A pre-wizard parent must fail closed.
export function createManualReturns({
  resolve,
  save,
  ApiError,
  proven = () => false,
  now = () => new Date().toISOString(),
}) {
  function context(input) {
    const { state, person, objectId } = resolve(input);
    if (!person.active || side(person) !== 'integrator')
      throw new ApiError('FORBIDDEN', 'Нет доступа');
    const row = state.rows.find((r) => r.obj === objectId && r.id === input.rowId);
    if (!row || row.shipped || row.resident) throw new ApiError('NOT_FOUND', 'Комплект недоступен');
    return { state, person, row, objectId };
  }
  return {
    async getManualReturn(input = {}) {
      const { state, person, row, objectId } = context(input);
      const r = row.returnToWork;
      return {
        objectId,
        rowId: row.id,
        revision: state.revision,
        canReturn: returnEligible(state, row, person, proven),
        active: active(r)
          ? {
              id: r.id,
              basis: r.basis,
              author: r.byName,
              at: r.at,
              state: row.paused ? (r.startedAt ? 'Приостановлена' : 'Ожидает начала') : 'В работе',
            }
          : null,
      };
    },
    async startManualReturn(input = {}) {
      const { state, person, row } = context(input);
      if (!manager(person))
        throw new ApiError('FORBIDDEN', 'Вернуть комплект может администратор или РП интегратора');
      if (input.expectedRevision !== state.revision || !Number.isSafeInteger(state.revision + 1))
        throw new ApiError('CONFLICT', 'Состояние изменилось. Обновите карточку.');
      if (!returnEligible(state, row, person, proven))
        throw new ApiError(
          'BLOCKED',
          'Вернуть можно только полностью готовый комплект с подтверждениями всех этапов',
        );
      const basis = typeof input.basis === 'string' ? input.basis.trim() : '';
      if (!basis) throw new ApiError('VALIDATION', 'Укажите основание возврата в работу');
      const at = now();
      const r = {
        id: 'RET-' + ++state.revision,
        kind: 'manual',
        status: 'Активен',
        basis,
        by: person.id,
        byName: person.name,
        at,
        newBox: false,
        previousReadyAt: row.readySnapshot.at,
      };
      row.returnToWork = r;
      Object.assign(row, { sealed: false, started: true, paused: true, phase: 'packing' });
      delete row.packing;
      row.finishJournal = [
        ...(row.finishJournal || []),
        {
          key: 'return-start',
          text: 'Комплект возвращён на стенд',
          by: person.id,
          at,
          revision: state.revision,
        },
      ];
      save(state);
      return { rowId: row.id, revision: state.revision };
    },
  };
}

// Call only inside successful packing → sealed transaction, never as a public command.
export function finalizeManualReturn(row, actorId, at, revision) {
  const r = row.returnToWork;
  if (!active(r)) return false;
  if (!row.sealed || !r.newBox || !row.packing?.done || row.worker !== actorId)
    throw new Error('Возврат нельзя закрыть без новой упаковки назначенным наладчиком');
  row.returnToWork = { ...r, status: 'Завершён', finishedAt: at, finishedBy: actorId };
  row.returnHistory = [...(row.returnHistory || []), structuredClone(row.returnToWork)];
  row.finishJournal = [
    ...(row.finishJournal || []),
    {
      key: 'return-finish',
      text: 'Доработка завершена, комплект упакован повторно',
      by: actorId,
      at,
      revision,
    },
  ];
  return true;
}
