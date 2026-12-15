// Удаление квартиры (Р-03): только в К1 «Не готов к сборке» и К2 «Не начат», только инженер
// (engineerCapable – право инженера по ролям аккаунта, как у «Параметров квартиры»). Общие
// правила клиента и эмулятора сервера: кнопку показывает только сервер (allowedActions карточки),
// команда повторяет все проверки в момент записи.
import type { KitStatus, Row, ServiceRequest, StoreDeps } from '../types/domain.ts';
import type { RoleClaim } from '../users_object/rules.ts';
import { engineerCapable } from '../users_object/rules.ts';
import { kitStatuses, statusAfterCommand } from '../api/kit-lifecycle.ts';

/** Статусы комплекта, в которых квартиру можно удалить (Р-03). */
export const DELETABLE_APARTMENT_STATUSES: readonly KitStatus[] = Object.freeze(['K1', 'K2']);

/** Предметная причина отказа 409 – статус комплекта вне К1, К2. */
export const APARTMENT_NOT_DELETABLE = 'APARTMENT_NOT_DELETABLE';

export const deleteApartmentTexts = Object.freeze({
  action: 'Удалить квартиру',
  title: (number: unknown) => `Удалить квартиру ${number}?`,
  body: 'Квартира и её назначения будут удалены из объекта. Действие нельзя отменить.',
  cancel: 'Отмена',
  confirm: 'Удалить',
  done: (number: unknown) => `Квартира ${number} удалена`,
  forbidden: 'Нет права на операцию',
  staleForm: 'Данные изменились. Закройте окно и откройте карточку снова.',
  blocked: (status: string) =>
    `Удалить можно только квартиру в статусе «${kitStatuses.K1}» или «${kitStatuses.K2}». ` +
    `Сейчас – «${status}».`,
  invalid: 'Некорректная команда',
  audit: (number: unknown, object: string) => `Удалена квартира ${number} (${object})`,
});

/** Статус комплекта для проверки удаления. */
export const apartmentKitStatus = (row: Row, services: ServiceRequest[] | unknown = []) =>
  statusAfterCommand(row, Array.isArray(services) ? (services as ServiceRequest[]) : []);

// Причина запрета по состоянию квартиры ('' – удаление разрешено). Роль и объект – у вызывающего.
export function deleteApartmentBlocker(row: Row, services: ServiceRequest[] | unknown = []) {
  const status = apartmentKitStatus(row, services);
  return DELETABLE_APARTMENT_STATUSES.includes(status)
    ? ''
    : deleteApartmentTexts.blocked(kitStatuses[status]);
}

export function canDeleteApartment(
  row: Row,
  {
    role,
    roles,
    objectId,
    services = [],
  }: RoleClaim & { objectId?: string | null; services?: ServiceRequest[] } = {},
) {
  return Boolean(
    row &&
      engineerCapable({ role, roles }) &&
      row.obj === objectId &&
      !deleteApartmentBlocker(row, services),
  );
}

// Контракт тела POST /commands/delete-apartment (сессия и роль – только из cookie).
export const deleteApartmentRequestFields = Object.freeze([
  'objectId',
  'apartmentId',
  'expectedRevision',
] as const);

// Эмулятор дополнительно получает поля доверенной сессии от адаптера.
const ALLOWED = new Set<string>([
  ...deleteApartmentRequestFields,
  'objectLabel',
  'roles',
  'role',
  'actorId',
  'displayName',
  'objectIds',
]);

/** Тело команды + поля доверенной сессии эмулятора. */
export interface DeleteApartmentRequest extends RoleClaim {
  objectId?: unknown;
  apartmentId?: unknown;
  expectedRevision?: unknown;
  objectLabel?: unknown;
  displayName?: unknown;
  [field: string]: unknown;
}

// Эмулятор команды POST /commands/delete-apartment. Порядок проверок: право → форма → строка
// объекта → ревизия → статус. Без права о состоянии данных не сообщаем.
export function createApartmentDeleteMethods({
  read,
  save,
  ApiError,
  now = () => new Date(),
}: StoreDeps & { now?: () => Date }) {
  const refuse = (code: string, message: string, extra?: Record<string, unknown>) =>
    Object.assign(new ApiError(code, message), extra || {});
  return {
    async deleteApartment(request: DeleteApartmentRequest = {}) {
      if (!engineerCapable(request)) throw refuse('FORBIDDEN', deleteApartmentTexts.forbidden);
      if (
        Object.keys(request).some((key) => !ALLOWED.has(key)) ||
        typeof request.apartmentId !== 'string'
      )
        throw refuse('VALIDATION', deleteApartmentTexts.invalid);
      const state = read();
      // Чужой объект и несуществующая квартира неразличимы.
      const row = state.rows.find(
        (item) => item.id === request.apartmentId && item.obj === request.objectId,
      );
      if (typeof request.objectId !== 'string' || !request.objectId || !row)
        throw refuse('NOT_FOUND', 'Запись недоступна');
      if (request.expectedRevision !== state.revision)
        throw refuse('CONFLICT', deleteApartmentTexts.staleForm, { reason: 'REVISION_MISMATCH' });
      const status = apartmentKitStatus(row, state.services);
      if (!DELETABLE_APARTMENT_STATUSES.includes(status))
        throw refuse('BLOCKED', deleteApartmentTexts.blocked(kitStatuses[status]), {
          reason: APARTMENT_NOT_DELETABLE,
          details: { status },
        });
      if (!Number.isSafeInteger(state.revision + 1))
        throw refuse('VALIDATION', 'Исчерпан счётчик ревизий');
      state.rows = state.rows.filter((item) => item.id !== row.id);
      state.deletedApartmentIds = [...(state.deletedApartmentIds || []), row.id];
      if (Array.isArray(state.services))
        state.services = state.services.filter((item) => item?.apt !== row.id);
      state.revision++;
      const object = typeof request.objectLabel === 'string' ? request.objectLabel : row.obj;
      state.registryAudit = [
        {
          at: now().toISOString(),
          role: 'engineer',
          who: typeof request.displayName === 'string' ? request.displayName : '',
          text: deleteApartmentTexts.audit(row.number, object),
        },
        ...(state.registryAudit || []),
      ];
      save(state);
      return {
        revision: state.revision,
        apartmentId: row.id,
        number: row.number,
        message: deleteApartmentTexts.done(row.number),
      };
    },
  };
}
