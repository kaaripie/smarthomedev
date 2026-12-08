// Операции API ЛК для отгрузки (демо-эмулятор). Подключаются в эмулятор так же, как
// createSelfAssignmentMethods: createShipmentMethods({ read, save, ApiError }).
// UI вызывает только эти операции; ручки УД для отгрузки не нужны (передача внутри ЛК).
import { workers as defaultWorkers } from '../domain.mjs';
import { configuration, projectTemplateState } from '../template-versions.mjs';
import {
  canCreateShipment,
  canViewShipments,
  checkShipmentList,
  normalizeApartmentIds,
  sameAgreedList,
  shipLabel,
  shipmentCandidateRows,
  shipmentRecord,
  shipmentTexts,
  validateShipmentDraft,
} from './shipment-rules.mjs';

const clone = (value) => structuredClone(value);

function templateCell(row, templates) {
  const current = configuration(row, templates);
  let state = null;
  try {
    state = projectTemplateState(row, templates);
  } catch {
    state = null;
  }
  return current
    ? { name: current.name, version: current.version, stateLabel: state?.label || '' }
    : null;
}

function workerCell(id, staff) {
  if (!id) return null;
  const found = staff.find((item) => item.id === id);
  return { id, name: found?.name || id };
}

function fail(ApiError, code, message, extra = {}) {
  const error = new ApiError(code, message);
  Object.assign(error, extra);
  return error;
}

// Сервис отгрузок. Каждый метод получает (session, input):
// session – только от сервера (кука/токен → actorId, role, objectIds), input – тело запроса.
// role/actorId/objectIds из input игнорируются: браузеру не доверяем.
export function createShipmentService({
  read,
  save,
  ApiError,
  now = () => new Date().toISOString(),
}) {
  function actor(session) {
    if (
      !session ||
      typeof session.actorId !== 'string' ||
      !session.actorId ||
      typeof session.role !== 'string' ||
      !Array.isArray(session.objectIds) ||
      session.objectIds.some((id) => typeof id !== 'string' || !id)
    ) {
      throw fail(ApiError, 'AUTH_REQUIRED', 'Требуется вход в систему');
    }
    return session;
  }
  function authorize(session, write) {
    const { role } = actor(session);
    if (!(write ? canCreateShipment(role) : canViewShipments(role))) {
      throw fail(ApiError, 'FORBIDDEN', shipmentTexts.forbidden);
    }
  }
  function context(state, objectId, session) {
    if (typeof objectId !== 'string' || !objectId) {
      throw fail(ApiError, 'VALIDATION', 'Укажите объект');
    }
    // Доступ к объекту – только по списку из серверной сессии; чужой объект неотличим от отсутствующего.
    // Fail closed: без списка объектов в сессии доступа нет (см. actor). Объект без квартир валиден.
    if (!session.objectIds.includes(objectId)) {
      throw fail(ApiError, 'NOT_FOUND', 'Объект не найден');
    }
    return {
      objectId,
      rows: state.rows,
      templates: state.templates || [],
      services: state.services || [],
    };
  }
  function ids(apartmentIds) {
    const result = normalizeApartmentIds(apartmentIds);
    if (result.error) throw fail(ApiError, 'VALIDATION', result.error, { field: 'apartmentIds' });
    return result.ids;
  }
  function listChanged(check) {
    return fail(ApiError, 'CONFLICT', shipmentTexts.listChanged, {
      reason: 'SHIPMENT_LIST_CHANGED',
      details: { items: check.items },
    });
  }

  return {
    async listShipmentCandidates(session, { objectId } = {}) {
      authorize(session, true);
      const state = read();
      const ctx = context(state, objectId, session);
      const items = shipmentCandidateRows(state.rows, ctx).map(({ row, ...item }) => ({
        ...item,
        number: row.number,
        section: row.section,
        extra: row.extra || '',
        floor: row.floor ?? null,
        kitCode: `KIT-${row.number}`,
        template: templateCell(row, ctx.templates),
        kitStatus: { key: 'packed', label: 'Собран' },
        worker: workerCell(row.worker, state.workers || defaultWorkers),
      }));
      return { revision: state.revision, items, total: items.length };
    },

    async listShipments(session, { objectId } = {}) {
      authorize(session, false);
      const state = read();
      context(state, objectId, session);
      const items = (state.shipments || [])
        .filter((item) => item.obj === objectId)
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));
      return { revision: state.revision, items: clone(items) };
    },

    // «Проверить список» и «Подготовить передачу» в реестре: только чтение.
    async checkShipment(session, { objectId, apartmentIds } = {}) {
      authorize(session, true);
      const state = read();
      const ctx = context(state, objectId, session);
      return { revision: state.revision, ...checkShipmentList(ids(apartmentIds), ctx) };
    },

    // «Подтвердить передачу»: повторная проверка согласованного списка и атомарная фиксация.
    async createShipment(
      session,
      {
        objectId,
        apartmentIds,
        agreedApartmentIds = apartmentIds,
        date,
        basis,
        idempotencyKey,
      } = {},
    ) {
      authorize(session, true);
      const { actorId } = session;
      const state = read();
      const ctx = context(state, objectId, session);
      const list = ids(apartmentIds);
      if (!sameAgreedList(ids(agreedApartmentIds), list)) {
        throw listChanged(checkShipmentList(list, ctx));
      }
      const draft = validateShipmentDraft({ date, basis });
      if (!draft.ok) {
        throw fail(ApiError, 'VALIDATION', draft.message, { details: { errors: draft.errors } });
      }
      const keys = state.shipmentIdempotency || {};
      if (idempotencyKey != null) {
        if (typeof idempotencyKey !== 'string' || !idempotencyKey) {
          throw fail(ApiError, 'VALIDATION', 'Некорректный ключ идемпотентности');
        }
        // Ключи изолированы по автору: чужой ключ не раскрывает чужую отгрузку.
        const previous = keys[`${actorId}:${idempotencyKey}`];
        if (previous) {
          const shipment = (state.shipments || []).find((item) => item.id === previous.shipmentId);
          if (
            shipment &&
            shipment.obj === objectId &&
            shipment.date === date &&
            shipment.basis === basis &&
            sameAgreedList(shipment.apartmentIds, list)
          ) {
            return { revision: state.revision, shipment: clone(shipment), replayed: true };
          }
          throw fail(ApiError, 'CONFLICT', 'Ключ идемпотентности уже использован');
        }
      }
      const check = checkShipmentList(list, ctx);
      if (!check.ok) throw listChanged(check);
      if (!Number.isSafeInteger(state.revision + 1)) {
        throw fail(ApiError, 'VALIDATION', 'Исчерпан счётчик ревизий');
      }

      const shipments = state.shipments || [];
      let sequence = Number.isSafeInteger(state.shipmentSequence) ? state.shipmentSequence : 0;
      let id;
      do id = `ship${++sequence}`;
      while (shipments.some((item) => item.id === id));
      const rows = list.map((rowId) => state.rows.find((row) => row.id === rowId));
      const at = now();
      const shipment = shipmentRecord({ id, objectId, date, basis, rows, actorId, at });
      for (const row of rows) {
        row.shipped = true;
        row.basis = basis;
        row.shipdate = date;
      }
      state.shipments = [...shipments, shipment];
      state.shipmentSequence = sequence;
      state.audit = [
        { who: actorId, at, text: `Отгрузка ${id}: ${rows.map(shipLabel).join(', ')}` },
        ...(state.audit || []),
      ];
      if (idempotencyKey != null) {
        state.shipmentIdempotency = {
          ...keys,
          [`${actorId}:${idempotencyKey}`]: { shipmentId: id },
        };
      }
      state.revision++;
      save(state);
      return {
        revision: state.revision,
        shipment: clone(shipment),
        message: shipmentTexts.done(rows.length),
      };
    },
  };
}

// Адаптер демо-эмулятора: демо-«сессия» – выбранная в стенде роль (как у остальных демо-методов).
// В HTTP-режиме role/actorId из тела удаляет клиент, а сервер берёт сессию сам.
// objectIds демо-сессии – объекты серверного состояния эмулятора (не из тела запроса);
// можно передать явный список или функцию options.objectIds(state).
// В релизе использовать createShipmentService с доверенной серверной сессией, не этот адаптер.
export function createShipmentMethods(options) {
  const service = createShipmentService(options);
  const scope = () => {
    if (Array.isArray(options.objectIds)) return options.objectIds;
    const state = options.read();
    if (typeof options.objectIds === 'function') return options.objectIds(state);
    return [...new Set(state.rows.map((row) => row.obj).filter(Boolean))];
  };
  return Object.fromEntries(
    Object.entries(service).map(([name, method]) => [
      name,
      ({ role, actorId, ...input } = {}) => method({ role, actorId, objectIds: scope() }, input),
    ]),
  );
}
