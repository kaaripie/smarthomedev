// Эмулятор серверных операций UC-02 поверх общего состояния реестра (read/save из api/demo.ts).
// Право (Р-02) — Администратор или роль engineer среди ролей аккаунта (apartmentFundCapable, без
// учёта порядка). roles приходят только от доверенного слоя.
import type { ApiErrorClass, CabinetState, Role, Row, StoreDeps } from '../types/domain.ts';
import type { ApartmentInput, ImportRowInput } from './apartment-rules.ts';
import {
  addApartmentError,
  classifyImportRows,
  generateExternalId,
  importCounts,
  isExternalId,
  normalizeApartmentInput,
  texts,
} from './apartment-rules.ts';
import { apartmentFundCapable } from '../users_object/rules.ts';
import { assignableTemplates, withAssignedTemplate } from '../templates/assignment.ts';

const IMPORT_LIMIT = 20000;

/** Объект операции, подтверждённый доверенным слоем сессии. */
interface ApartmentObject {
  id: string;
  label: string;
}

/** Тело команд UC-02 вместе с полями доверенного слоя (role/roles/objectId/objectLabel). */
export interface ApartmentRequest extends ApartmentInput {
  role?: Role;
  roles?: Role[];
  objectId?: unknown;
  objectLabel?: unknown;
  externalId?: unknown;
  /** Необязательный шаблон новой квартиры: последняя опубликованная версия семейства объекта. */
  templateId?: unknown;
  expectedRevision?: number;
  fileName?: unknown;
  rows?: unknown;
}

export function createApartmentMethods({
  read,
  save,
  ApiError,
  random,
  now = () => new Date(),
}: StoreDeps & {
  ApiError: ApiErrorClass;
  random?: (n: number) => ArrayLike<number>;
  now?: () => Date;
}) {
  // objectId/objectLabel приходят только от доверенного слоя сессии (после проверки доступа
  // к объекту), а не из тела запроса клиента.
  const authorize = ({
    role,
    roles,
    objectId,
    objectLabel,
  }: ApartmentRequest = {}): ApartmentObject => {
    if (!apartmentFundCapable({ role, roles })) throw new ApiError('FORBIDDEN', texts.forbidden);
    if (
      typeof objectId !== 'string' ||
      !objectId ||
      typeof objectLabel !== 'string' ||
      !objectLabel
    )
      throw new ApiError('NOT_FOUND', 'Запись недоступна');
    return { id: objectId, label: objectLabel };
  };
  // Номер уникален в пределах объекта; внешний ID — во всём хранилище.
  const numbers = (state: CabinetState, object: ApartmentObject) =>
    new Set(state.rows.filter((row) => row.obj === object.id).map((row) => String(row.number)));
  const externalIds = (state: CabinetState) =>
    new Set(state.rows.map((row) => row.externalId).filter((id): id is string => Boolean(id)));
  function nextId(state: CabinetState) {
    state.apartmentCounter ??= Math.max(
      0,
      ...state.rows.map((row) => Number(/^a(\d+)$/.exec(row.id)?.[1] || 0)),
    );
    let id: string;
    do id = `a${++state.apartmentCounter}`;
    while (state.rows.some((row) => row.id === id));
    return id;
  }
  // Команда фиксирует снимок, на котором пользователь видел форму/предпросмотр. Если данные
  // объекта изменились, запись не выполняется и успех не объявляется (в v8.12 один браузер,
  // конфликта не возникало; на сервере без этой проверки возможен ложный успех).
  function current(state: CabinetState, expectedRevision: number | undefined, text: string) {
    if (expectedRevision !== state.revision) throw new ApiError('CONFLICT', text);
  }
  function bump(state: CabinetState) {
    if (!Number.isSafeInteger(state.revision + 1))
      throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
    state.revision++;
  }
  // Роль записи журнала – та, по которой выполнена операция фонда квартир.
  const auditRole = ({ role, roles }: ApartmentRequest): Role =>
    (Array.isArray(roles) ? !roles.includes('engineer') : role === 'admin') ? 'admin' : 'engineer';
  function audit(state: CabinetState, text: string, request: ApartmentRequest) {
    state.registryAudit = [
      { at: now().toISOString(), role: auditRole(request), text },
      ...(state.registryAudit || []),
    ];
  }
  function row(
    state: CabinetState,
    object: ApartmentObject,
    input: ReturnType<typeof normalizeApartmentInput>,
    externalId: string,
  ): Row & { number: string; externalId: string } {
    return {
      id: nextId(state),
      obj: object.id,
      number: input.number,
      floor: input.floor === '' ? '' : Number(input.floor),
      section: Number(input.section),
      extra: input.extra,
      externalId,
    };
  }
  function importRows(rows: unknown) {
    if (!Array.isArray(rows) || rows.length > IMPORT_LIMIT)
      throw new ApiError('VALIDATION', 'За один раз можно импортировать до 20 000 строк');
    return rows.map((value: unknown) => {
      const item = value as ImportRowInput | null;
      if (!item || typeof item !== 'object' || !Number.isSafeInteger(item.line))
        throw new ApiError('VALIDATION', 'Некорректная строка импорта');
      return { line: item.line as number, ...normalizeApartmentInput(item) };
    });
  }
  const fileName = (name: unknown) => {
    if (typeof name !== 'string' || !name.trim() || name.length > 255)
      throw new ApiError('VALIDATION', 'Укажите имя файла');
    return name.trim();
  };

  return {
    async suggestApartmentExternalId(request: ApartmentRequest = {}) {
      authorize(request);
      const state = read();
      return {
        revision: state.revision,
        externalId: generateExternalId(externalIds(state), random),
      };
    },
    async createApartment(request: ApartmentRequest = {}) {
      const object = authorize(request);
      const { externalId } = request;
      const state = read();
      current(state, request.expectedRevision, texts.staleForm);
      const value = normalizeApartmentInput(request);
      const error = addApartmentError(value, numbers(state, object));
      if (error) throw new ApiError('VALIDATION', error);
      const taken = externalIds(state);
      // Как в v8.12: если показанный ID успели занять — молча выдаём новый.
      const id =
        isExternalId(externalId) && !taken.has(externalId as string)
          ? (externalId as string)
          : generateExternalId(taken, random);
      // Шаблон – по правилу назначения реестра (assign kind 'template'): та же цель, тот же
      // снимок, в одной записи с квартирой. Право создания квартиры и назначения шаблона – одно.
      const { templateId } = request;
      if (templateId !== undefined && templateId !== null && typeof templateId !== 'string')
        throw new ApiError('VALIDATION', texts.templateUnavailable);
      const target = templateId
        ? assignableTemplates(state, object.id).find((t) => t.id === templateId)
        : null;
      if (templateId && !target) throw new ApiError('VALIDATION', texts.templateUnavailable);
      const plain = row(state, object, value, id);
      const created = target ? withAssignedTemplate(plain, target) : plain;
      state.rows.push(created);
      bump(state);
      const label = target ? `${target.name} · v${target.version}` : '';
      audit(
        state,
        `Добавлена квартира ${plain.number} (${object.label}), внешний ID ${id}` +
          (target ? `, шаблон ${label}` : ''),
        request,
      );
      save(state);
      return {
        revision: state.revision,
        apartment: {
          id: plain.id,
          number: plain.number,
          externalId: id,
          ...(target ? { templateId: target.id } : {}),
        },
        message: target
          ? texts.addedWithTemplate(plain.number, id, label)
          : texts.added(plain.number, id),
      };
    },
    async previewApartmentImport(request: ApartmentRequest = {}) {
      const object = authorize(request);
      const file = fileName(request.fileName);
      const state = read();
      const items = classifyImportRows(importRows(request.rows), numbers(state, object));
      return { revision: state.revision, fileName: file, items, counts: importCounts(items) };
    },
    async commitApartmentImport(request: ApartmentRequest = {}) {
      const object = authorize(request);
      const file = fileName(request.fileName);
      const state = read();
      current(state, request.expectedRevision, texts.stalePreview);
      const existing = numbers(state, object);
      // Сервер повторно проверяет выбранные строки: в импорт идут только «Новая».
      const items = classifyImportRows(importRows(request.rows), existing).filter(
        (item) => item.status === 'new',
      );
      if (!items.length) throw new ApiError('VALIDATION', texts.selectNew);
      const taken = externalIds(state);
      const created: Array<{ id: string; number: unknown; externalId: unknown; line: number }> = [];
      for (const item of items) {
        if (existing.has(item.number)) continue;
        const next = row(state, object, item, generateExternalId(taken, random));
        state.rows.push(next);
        existing.add(next.number);
        created.push({
          id: next.id,
          number: next.number,
          externalId: next.externalId,
          line: item.line as number,
        });
      }
      bump(state);
      audit(state, `Импортировано квартир из ${file}: ${created.length}`, request);
      save(state);
      return {
        revision: state.revision,
        count: created.length,
        created,
        message: texts.imported(created.length),
      };
    },
  };
}
