import type {
  CabinetState,
  Role,
  Row,
  ServiceRequest,
  Shipment,
  Template,
} from '../types/domain.ts';
import { safePointReason } from '../api/pairing-pause.ts';
// Чистые правила отгрузки комплектов застройщику (UC-17).
// Эталон – прототип v8.12: shippingRows, shippingReady, reason(a,'shipment'), confirmShipment,
// finishShipment, showShipmentChanged. Модуль не зависит от UI и хранилища; эмулятор ЛК и
// будущий Go-сервер обязаны применять те же правила на каждом шаге (проверка, фиксация).
import { activeChange, configuration, pendingVersionDecision } from '../template-versions.ts';

export const SHIPMENT_BASIS_MAX = 10000;

export const shipmentTexts = Object.freeze({
  forbidden: 'Раздел доступен руководителю проекта.',
  noSelection: 'Выберите комплекты',
  noDateOrBasis: 'Укажите дату и основание передачи',
  invalidDate: 'Укажите дату передачи в формате ГГГГ-ММ-ДД',
  basisTooLong: `Основание передачи не длиннее ${SHIPMENT_BASIS_MAX} символов`,
  listChanged: 'Список комплектов изменился',
  listChangedHint: 'Передача не выполнена. Проверьте готовность и выберите комплекты заново.',
  available: 'Доступен',
  unavailableLabel: 'Запись недоступна',
  unavailableMessage: 'Нет доступа',
  done: (count: number) => `Передача зафиксирована: ${count} комплектов`,
});

// Причины недоступности в порядке прототипа reason(a,'shipment'): первая сработавшая побеждает.
export const shipmentReasons = Object.freeze({
  KIT_IN_REWORK: 'Комплект на доработке: после неё нужно заново упаковать комплект',
  VERSION_DECISION_PENDING: 'Требуется решение инженера по новой версии',
  SERVICE_OR_CHANGE_OPEN: 'Открыт сервис или работа по изменению',
  OTHER_OBJECT: 'Другой объект',
  RESIDENT_ACCEPTED: 'Комплект у жителя',
  ALREADY_SHIPPED: 'Уже у застройщика',
  NOT_SEALED: 'Нет подтверждённой упаковки и пломбы',
  PROBLEM_OR_OPERATION: 'Есть проблема или незавершённая операция',
  NO_PUBLISHED_CONFIG: 'Нет опубликованной конфигурации',
});

// ACCESS_MATRIX.shipments: rp – «изменение» (Р-77: отгрузку оформляет только РП интегратора),
// admin и dev – «чтение», остальные – «недоступен».
const shipmentAccess: Readonly<Partial<Record<Role, 'write' | 'read'>>> = Object.freeze({
  admin: 'read',
  rp: 'write',
  dev: 'read',
});

export function shipmentAccessLevel(role: Role) {
  return Object.hasOwn(shipmentAccess, role) ? shipmentAccess[role]! : 'none';
}
export const canViewShipments = (role: Role) => shipmentAccessLevel(role) !== 'none';
export const canCreateShipment = (role: Role) => shipmentAccessLevel(role) === 'write';

const closedServiceStatuses = ['Закрыто', 'Отозвано', 'Завершена', 'Отклонена', 'Отозвана'];
export const isOpenService = (service: { status?: unknown } | null | undefined) =>
  Boolean(service) && !closedServiceStatuses.includes(service!.status as string);

// Активная доработка: модель репозитория (rework:true) или прототипа (returnToWork.status).
export const reworkActive = (row: Row) =>
  Boolean(row?.rework) || row?.returnToWork?.status === 'Активен';

// Открытый сервис: флаг строки или открытая заявка в state.services.
export function serviceOpen(row: Row, services: ServiceRequest[] = []) {
  if (row?.service && typeof row.service === 'object') return isOpenService(row.service);
  if (row?.service) return true;
  return (
    Array.isArray(services) && services.some((item) => item?.apt === row.id && isOpenService(item))
  );
}

function safePendingDecision(row: Row, templates: Template[]) {
  try {
    return Boolean(pendingVersionDecision(row, templates));
  } catch {
    // Повреждённое задание версии не должно делать комплект отгружаемым.
    return true;
  }
}

/** Контекст правил отгрузки: объект и срез состояния кабинета. */
export interface ShipmentContext {
  objectId: string;
  templates?: Template[];
  services?: ServiceRequest[];
  pairingSearches?: CabinetState['pairingSearches'];
}

export type ShipmentReason = keyof typeof shipmentReasons;

// reason(a,'shipment'): '' – комплект можно передать.
export function shipmentBlockerCode(
  row: Row,
  { objectId, templates = [], services = [], pairingSearches }: ShipmentContext,
): ShipmentReason | '' {
  if (reworkActive(row)) return 'KIT_IN_REWORK';
  if (safePendingDecision(row, templates)) return 'VERSION_DECISION_PENDING';
  if (serviceOpen(row, services) || activeChange(row)) return 'SERVICE_OR_CHANGE_OPEN';
  if (row.obj !== objectId) return 'OTHER_OBJECT';
  if (row.resident) return 'RESIDENT_ACCEPTED';
  if (row.shipped) return 'ALREADY_SHIPPED';
  if (!row.sealed) return 'NOT_SEALED';
  if (safePointReason({ pairingSearches }, row) || (row.started && !row.paused))
    return 'PROBLEM_OR_OPERATION';
  if (!configuration(row, templates)) return 'NO_PUBLISHED_CONFIG';
  return '';
}

export function shipmentBlocker(row: Row, context: ShipmentContext) {
  const code = shipmentBlockerCode(row, context);
  return code ? { reason: code, message: shipmentReasons[code] } : null;
}

// stageKey(a)==='packed' для неотгруженного и не у жителя: валидный шаблон и (пломба | доработка).
const packed = (row: Row, templates: Template[]) =>
  Boolean(configuration(row, templates)) && Boolean(row.sealed || reworkActive(row));

// shippingReady(a)
export function shippingReady(row: Row, context: ShipmentContext) {
  return Boolean(
    row &&
      row.obj === context.objectId &&
      !row.shipped &&
      !row.resident &&
      packed(row, context.templates || []) &&
      !shipmentBlockerCode(row, context),
  );
}

const naturalNumber = (a: Row, b: Row) =>
  String(a.number).localeCompare(String(b.number), 'ru', { numeric: true });

// shippingRows(): строки таблицы «Собранные неотгруженные комплекты».
export function shipmentCandidateRows(rows: Row[], context: ShipmentContext) {
  const templates = context.templates || [];
  return rows
    .filter(
      (row) =>
        row.obj === context.objectId &&
        !row.shipped &&
        !row.resident &&
        packed(row, templates) &&
        !reworkActive(row),
    )
    .sort(naturalNumber)
    .map((row) => {
      const blocker = shipmentBlocker(row, context);
      return { apartmentId: row.id, row, selectable: !blocker, blocker };
    });
}

export const shipLabel = (row: Row) =>
  `${row.number}, секция ${row.section}${row.extra ? `, ${row.extra}` : ''}`;

// Выбор: непустой массив непустых строк; дубликаты схлопываются с сохранением порядка.
export function normalizeApartmentIds(ids: unknown): { error: string } | { ids: string[] } {
  if (!Array.isArray(ids) || !ids.length) return { error: shipmentTexts.noSelection };
  if (ids.some((id) => typeof id !== 'string' || !id.trim())) {
    return { error: shipmentTexts.noSelection };
  }
  return { ids: [...new Set(ids as string[])] };
}

// Календарная дата YYYY-MM-DD (input type=date); ограничений min/max в эталоне нет.
export function isShipmentDate(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

// Шаг 1 мастера «Проверить список»: пустая дата или пустое после trim основание – общий текст.
// Основание хранится как введено (без trim), как в прототипе.
export function validateShipmentDraft({ date, basis }: { date?: unknown; basis?: unknown } = {}) {
  const errors: Array<{ field: 'date' | 'basis'; message: string }> = [];
  if (typeof date !== 'string' || !date || typeof basis !== 'string' || !basis.trim()) {
    errors.push({ field: !date ? 'date' : 'basis', message: shipmentTexts.noDateOrBasis });
    return { ok: false, message: shipmentTexts.noDateOrBasis, errors };
  }
  if (!isShipmentDate(date)) errors.push({ field: 'date', message: shipmentTexts.invalidDate });
  if (basis.length > SHIPMENT_BASIS_MAX) {
    errors.push({ field: 'basis', message: shipmentTexts.basisTooLong });
  }
  return errors.length
    ? { ok: false, message: errors[0].message, errors }
    : { ok: true, message: '', errors };
}

// checkShipment / showShipmentChanged: результат по каждой позиции согласованного списка.
export function checkShipmentList(
  ids: string[],
  { rows, ...context }: ShipmentContext & { rows: Row[] },
) {
  const items = ids.map((id) => {
    const row = rows.find((item) => item.id === id);
    if (!row || row.obj !== context.objectId) {
      return {
        apartmentId: id,
        label: shipmentTexts.unavailableLabel,
        ok: false,
        reason: 'NOT_FOUND',
        message: shipmentTexts.unavailableMessage,
      };
    }
    const ok = shippingReady(row, context);
    // Не «Собран» без иной причины возможно только без пломбы.
    const code = ok ? '' : shipmentBlockerCode(row, context) || 'NOT_SEALED';
    return {
      apartmentId: id,
      label: shipLabel(row),
      ok,
      reason: code || null,
      message: ok ? shipmentTexts.available : shipmentReasons[code as ShipmentReason],
    };
  });
  return { ok: items.length > 0 && items.every((item) => item.ok), items };
}

// Согласованный список фиксируется на шаге 2; при подтверждении клиент повторяет его без изменений.
export function sameAgreedList(agreed: unknown, requested: unknown) {
  return (
    Array.isArray(agreed) &&
    Array.isArray(requested) &&
    agreed.length === requested.length &&
    agreed.every((id, index) => id === (requested as unknown[])[index])
  );
}

export function shipmentRecord({
  id,
  objectId,
  date,
  basis,
  rows,
  actorId,
  at,
}: {
  id: string;
  objectId: string;
  date: string;
  basis: string;
  rows: Row[];
  actorId: string;
  at: string;
}): Shipment {
  return {
    id,
    obj: objectId,
    date,
    basis,
    apartmentIds: rows.map((row) => row.id),
    numbers: rows.map((row) => row.number),
    items: rows.map((row) => ({
      id: row.id,
      number: row.number,
      section: row.section,
      extra: row.extra,
      kit: `KIT-${row.number}`,
    })),
    createdAt: at,
    createdBy: actorId,
  };
}
