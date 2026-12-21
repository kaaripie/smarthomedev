// «Параметры квартиры» (v8.12 canEditApartmentParams / openApartmentParams / saveApartmentParams).
// Общие правила клиента и эмулятора сервера. Номер и внешний ID только для чтения: команда их не
// принимает, поэтому дубли номера этой командой возникнуть не могут.
import type { Row, ServiceRequest, StoreDeps } from '../types/domain.ts';
import { apartmentFundCapable, engineerCapable } from '../users_object/rules.ts';
import type { RoleClaim } from '../users_object/rules.ts';

/** Поля параметров квартиры в форме и теле команды (строки формы или числа). */
export interface ApartmentParamsInput {
  section?: unknown;
  floor?: unknown;
  extra?: unknown;
}

/** Тело POST /commands/update-apartment-params + поля доверенной сессии эмулятора. */
export interface UpdateApartmentParamsRequest extends ApartmentParamsInput, RoleClaim {
  objectId?: unknown;
  apartmentId?: unknown;
  expectedRevision?: unknown;
  [field: string]: unknown;
}

export const paramsTexts = Object.freeze({
  section: 'Секция — целое число от 1 до 50',
  extra: 'Дополнительно — не более 200 символов',
  floor: 'Этаж — целое число от -10 до 200',
  saved: 'Параметры квартиры сохранены',
  staleForm: 'Данные изменились. Закройте форму и откройте её снова.',
  forbidden: 'Нет права на операцию',
  resident: 'Комплект у жителя',
  shipped: 'Комплект у застройщика. Изменения доступны только по сервисному обращению.',
  readonlyField: 'Номер и внешний ID квартиры не изменяются',
  invalid: 'Некорректная команда',
});

const SERVICE_STARTED = 'Работы начаты';
// Единое правило allow('engineer') — users_object/rules.ts (engineerCapable); фонд квартир
// (Р-02: Администратор и инженер) — apartmentFundCapable.
export { apartmentFundCapable, engineerCapable };

// proto serviceActive(a): в журнале сервиса есть обращение квартиры со статусом «Работы начаты».
// Флаг row.service без статуса (модель сида) работ не означает — fail-closed.
export function serviceStarted(row: Row, services: ServiceRequest[] | unknown = []) {
  if (row?.service && typeof row.service === 'object' && row.service.status === SERVICE_STARTED)
    return true;
  return (
    Array.isArray(services) &&
    services.some(
      (item: ServiceRequest | null) => item?.apt === row?.id && item?.status === SERVICE_STARTED,
    )
  );
}

// Причина запрета по состоянию квартиры ('' — правка разрешена). Роль и объект проверяет вызывающий.
export function paramsBlocker(row: Row, services: ServiceRequest[] | unknown = []) {
  if (row.resident) return paramsTexts.resident;
  if (row.shipped && !serviceStarted(row, services)) return paramsTexts.shipped;
  return '';
}

// proto canEditApartmentParams(a): a.obj===obj && allow('engineer') && !a.resident &&
// (!a.shipped || serviceActive(a)).
export function canEditApartmentParams(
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
      !paramsBlocker(row, services),
  );
}

const str = (value: unknown) => (value == null ? '' : String(value)).trim();

// Порядок проверок как в saveApartmentParams: секция → дополнительно → этаж.
export function apartmentParamsError({ section, floor, extra }: ApartmentParamsInput = {}) {
  const raw = str(section);
  const number = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(number) || number < 1 || number > 50)
    return paramsTexts.section;
  if (str(extra).length > 200) return paramsTexts.extra;
  const level = str(floor);
  if (level && (!/^-?\d+$/.test(level) || Number(level) < -10 || Number(level) > 200))
    return paramsTexts.floor;
  return '';
}

export function normalizeApartmentParams({ section, floor, extra }: ApartmentParamsInput = {}) {
  const level = str(floor);
  return {
    section: Number(str(section)),
    floor: level === '' ? '' : Number(level),
    extra: str(extra),
  };
}

// proto aptMeta(a): «Этаж N, секция M, дополнительно»; пустой этаж не выдумывается.
export function apartmentMeta(row: Row) {
  const parts: string[] = [];
  if (row.floor !== '' && row.floor != null) parts.push('Этаж ' + row.floor);
  parts.push('секция ' + row.section);
  return parts.join(', ') + (row.extra ? ', ' + row.extra : '');
}

export const paramsAudit = (row: Row) =>
  'Изменены параметры квартиры ' +
  row.number +
  ': этаж ' +
  row.floor +
  ', секция ' +
  row.section +
  ', дополнительно: ' +
  row.extra;

// Контракт тела POST /commands/update-apartment-params (сессия и роль — только из cookie).
export const apartmentParamsRequestFields = Object.freeze([
  'objectId',
  'apartmentId',
  'section',
  'floor',
  'extra',
  'expectedRevision',
]);
// Эмулятор дополнительно получает поля доверенной сессии от адаптера.
const ALLOWED = new Set([
  ...apartmentParamsRequestFields,
  'objectLabel',
  'roles',
  'role',
  'actorId',
  'displayName',
  'objectIds',
]);

// Эмулятор команды POST /commands/update-apartment-params.
export function createApartmentParamsMethods({
  read,
  save,
  ApiError,
  now = () => new Date(),
}: StoreDeps & { now?: () => Date }) {
  return {
    async updateApartmentParams(request: UpdateApartmentParamsRequest = {}) {
      if (!engineerCapable(request)) throw new ApiError('FORBIDDEN', paramsTexts.forbidden);
      if ('number' in request || 'externalId' in request)
        throw new ApiError('VALIDATION', paramsTexts.readonlyField);
      if (Object.keys(request).some((key) => !ALLOWED.has(key)))
        throw new ApiError('VALIDATION', paramsTexts.invalid);
      for (const key of ['section', 'floor', 'extra'])
        if (request[key] != null && !['string', 'number'].includes(typeof request[key]))
          throw new ApiError('VALIDATION', paramsTexts.invalid);
      const state = read();
      // Чужой объект и несуществующая квартира неразличимы.
      const row = state.rows.find(
        (item) => item.id === request.apartmentId && item.obj === request.objectId,
      );
      if (typeof request.objectId !== 'string' || !request.objectId || !row)
        throw new ApiError('NOT_FOUND', 'Запись недоступна');
      if (request.expectedRevision !== state.revision)
        throw new ApiError('CONFLICT', paramsTexts.staleForm);
      const blocker = paramsBlocker(row, state.services);
      if (blocker) throw new ApiError('BLOCKED', blocker);
      const error = apartmentParamsError(request);
      if (error) throw new ApiError('VALIDATION', error);
      if (!Number.isSafeInteger(state.revision + 1))
        throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
      Object.assign(row, normalizeApartmentParams(request), { sectionExtraV: 1 });
      state.revision++;
      state.registryAudit = [
        { at: now().toISOString(), role: 'engineer', text: paramsAudit(row) },
        ...(state.registryAudit || []),
      ];
      save(state);
      return {
        revision: state.revision,
        apartment: {
          id: row.id,
          number: row.number,
          floor: row.floor,
          section: row.section,
          extra: row.extra,
          externalId: row.externalId ?? '',
        },
        message: paramsTexts.saved,
      };
    },
  };
}
