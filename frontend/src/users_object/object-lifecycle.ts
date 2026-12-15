// Удаление и архив объекта (Р-04): администратор на вкладке «Об объекте». Объект без отгруженных
// квартир удаляется целиком, с отгруженными – только переводится в архив. Действие выбирает
// сервер (getObjectInfo.lifecycle.actions), команда повторяет проверку в момент записи.
// Архив: объект и его квартиры остаются для чтения, работ и сервиса; реквизиты объекта не
// меняются, новые квартиры не заводятся. Р-128: удаление без отгрузок запрещено при активной
// наладке или работах (квартира вне К1/К2, открытая доработка или сервис); администратор может
// вернуть объект из архива.
import type { CabinetObject, CabinetState, Row } from '../types/domain.ts';
import { statusAfterCommand } from '../api/kit-lifecycle.ts';
import { reworkActive, serviceOpen } from '../shipments_service/shipment-rules.ts';

/** Предметные причины отказа 409. */
export const OBJECT_HAS_SHIPPED = 'OBJECT_HAS_SHIPPED';
export const OBJECT_NOTHING_SHIPPED = 'OBJECT_NOTHING_SHIPPED';
export const OBJECT_ARCHIVED = 'OBJECT_ARCHIVED';
export const OBJECT_HAS_ACTIVE_WORK = 'OBJECT_HAS_ACTIVE_WORK';
export const OBJECT_NOT_ARCHIVED = 'OBJECT_NOT_ARCHIVED';

export const OBJECT_LIFECYCLE_ACTIONS = Object.freeze([
  'deleteObject',
  'archiveObject',
  'restoreObject',
] as const);
export type ObjectLifecycleAction = (typeof OBJECT_LIFECYCLE_ACTIONS)[number];

export const objectLifecycleTexts = Object.freeze({
  section: 'Удаление и архив',
  archivedBadge: 'В архиве',
  archivedOption: (name: string) => `${name} · архив`,
  archivedNote: 'Объект в архиве: реквизиты не меняются, новые квартиры не заводятся.',
  restoreHint: 'Объект можно вернуть из архива – реквизиты и квартиры снова можно менять.',
  restoreAction: 'Вернуть из архива',
  restoreTitle: (name: string) => `Вернуть объект «${name}» из архива?`,
  restoreBody:
    'Объект снова станет доступен для редактирования: реквизиты, добавление и удаление квартир.',
  restoreConfirm: 'Вернуть из архива',
  restored: (name: string) => `Объект «${name}» возвращён из архива`,
  notArchived: 'Объект не в архиве.',
  activeWork: (numbers: string[]) =>
    'Удалить нельзя: на объекте идут наладка или работы – квартиры ' +
    numbers.slice(0, 5).join(', ') +
    (numbers.length > 5 ? ` и ещё ${numbers.length - 5}` : '') +
    '.',
  auditRestored: (name: string) => `Объект ${name} возвращён из архива`,
  deleteHint: 'Отгруженных квартир нет – объект можно удалить вместе с квартирами и шаблонами.',
  archiveHint: (shipped: number) =>
    `Отгружено квартир: ${shipped}. Удалить объект нельзя, его можно только перевести в архив.`,
  deleteAction: 'Удалить объект',
  archiveAction: 'Перевести в архив',
  deleteTitle: (name: string) => `Удалить объект «${name}»?`,
  deleteBody: (apartments: number) =>
    `Будут удалены объект, квартиры (${apartments}), шаблоны и доступ команды к объекту. ` +
    'Действие нельзя отменить.',
  archiveTitle: (name: string) => `Перевести объект «${name}» в архив?`,
  archiveBody:
    'Объект останется для чтения, работ и сервиса по отгруженным квартирам. Реквизиты объекта ' +
    'и состав квартир изменить будет нельзя. Вернуть объект из архива нельзя.',
  cancel: 'Отмена',
  deleteConfirm: 'Удалить',
  archiveConfirm: 'Перевести в архив',
  deleted: (name: string) => `Объект «${name}» удалён`,
  archivedDone: (name: string) => `Объект «${name}» переведён в архив`,
  hasShipped: (shipped: number) =>
    `Удалить объект нельзя: отгружено квартир – ${shipped}. Переведите объект в архив.`,
  nothingShipped: 'Отгруженных квартир нет – объект удаляется, а не переводится в архив.',
  archived: 'Объект в архиве. Изменения недоступны.',
  auditDeleted: (name: string, apartments: number) =>
    `Удалён объект ${name} (квартир: ${apartments})`,
  auditArchived: (name: string, shipped: number) =>
    `Объект ${name} переведён в архив (отгружено квартир: ${shipped})`,
});

/** Отгружен ли комплект квартиры: К9–К14 (у застройщика, сервис, у жителя). */
export const shippedApartment = (row: Row) => Boolean(row.shipped || row.resident);

export interface ObjectLifecycleBlocker {
  reason: string;
  message: string;
  apartments: string[];
}

export interface ObjectLifecycle {
  archived: boolean;
  apartments: number;
  shipped: number;
  actions: ObjectLifecycleAction[];
  /** Причина недоступности действия (кнопка видна, но неактивна, причина – под ней). */
  blockers: Partial<Record<ObjectLifecycleAction, ObjectLifecycleBlocker>>;
}

/** Р-128: идёт ли по квартире наладка или работа – статус вне К1/К2, доработка или сервис. */
export function apartmentInWork(row: Row, services: CabinetState['services'] = []) {
  const list = Array.isArray(services) ? services : [];
  return (
    !['K1', 'K2'].includes(statusAfterCommand(row, list)) ||
    reworkActive(row) ||
    serviceOpen(row, list)
  );
}

/** Р-128: квартиры объекта с активной наладкой или работами (номера по порядку реестра). */
export function activeWorkApartments(state: CabinetState, objectId: string) {
  return (state.rows || [])
    .filter((row) => row.obj === objectId && apartmentInWork(row, state.services))
    .map((row) => String(row.number));
}

export function activeWorkBlocker(state: CabinetState, objectId: string) {
  const apartments = activeWorkApartments(state, objectId);
  return apartments.length
    ? {
        reason: OBJECT_HAS_ACTIVE_WORK,
        message: objectLifecycleTexts.activeWork(apartments),
        apartments,
      }
    : null;
}

/** Сводка для «Об объекте»: число квартир, отгруженных и доступное действие администратора. */
export function objectLifecycle(
  state: CabinetState,
  object: CabinetObject,
  { admin }: { admin: boolean },
): ObjectLifecycle {
  const rows = (state.rows || []).filter((row) => row.obj === object.id);
  const shipped = rows.filter(shippedApartment).length;
  const archived = object.archived === true;
  const actions: ObjectLifecycleAction[] = !admin
    ? []
    : archived
      ? ['restoreObject']
      : shipped
        ? ['archiveObject']
        : ['deleteObject'];
  const blockers: ObjectLifecycle['blockers'] = {};
  if (actions.includes('deleteObject')) {
    const blocker = activeWorkBlocker(state, object.id);
    if (blocker) blockers.deleteObject = blocker;
  }
  return { archived, apartments: rows.length, shipped, actions, blockers };
}

// Удаление объекта одной записью: квартиры, их заявки, шаблоны объекта, отгрузки и доступ
// сотрудников. Журналы аудита и архив работ не правятся.
export function removeObject(state: CabinetState, objectId: string) {
  const rowIds = new Set(state.rows.filter((row) => row.obj === objectId).map((row) => row.id));
  const templateIds = new Set(
    (state.templates || []).filter((item) => item.obj === objectId).map((item) => item.id),
  );
  state.rows = state.rows.filter((row) => !rowIds.has(row.id));
  if (rowIds.size) state.deletedApartmentIds = [...(state.deletedApartmentIds || []), ...rowIds];
  if (Array.isArray(state.apartments))
    state.apartments = state.apartments.filter((row) => !rowIds.has(row.id));
  state.templates = (state.templates || []).filter((item) => !templateIds.has(item.id));
  if (Array.isArray(state.services))
    state.services = state.services.filter((item) => !rowIds.has(item?.apt as string));
  if (Array.isArray(state.shipments))
    state.shipments = state.shipments.filter((item) => item.obj !== objectId);
  if (Array.isArray(state.residentInvitations))
    state.residentInvitations = state.residentInvitations.filter((item) => !rowIds.has(item.rowId));
  if (state.pairingSearches) delete state.pairingSearches[objectId];
  for (const id of templateIds) delete state.templateRevisions?.[id];
  for (const key of Object.keys(state.templateFamilies || {}))
    if (key.startsWith(objectId + ':')) delete state.templateFamilies![key];
  for (const person of state.people)
    person.objects = person.objects.filter((id) => id !== objectId);
  state.objects = state.objects.filter((item) => item.id !== objectId);
  return { apartments: rowIds.size, templates: templateIds.size };
}
