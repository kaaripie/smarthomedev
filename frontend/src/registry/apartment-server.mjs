// Эмулятор серверных операций UC-02 поверх общего состояния реестра (read/save из api/demo.mjs).
// Право — роль engineer среди ролей аккаунта (v8.12 allow('engineer'): me().roles.includes('engineer'),
// без учёта порядка; admin без engineer не проходит). roles приходят только от доверенного слоя.
import {
  addApartmentError,
  classifyImportRows,
  generateExternalId,
  importCounts,
  isExternalId,
  normalizeApartmentInput,
  texts,
} from './apartment-rules.mjs';
import { engineerCapable } from './apartment-params.mjs';

const IMPORT_LIMIT = 20000;

export function createApartmentMethods({ read, save, ApiError, random, now = () => new Date() }) {
  // objectId/objectLabel приходят только от доверенного слоя сессии (после проверки доступа
  // к объекту), а не из тела запроса клиента.
  const authorize = ({ role, roles, objectId, objectLabel } = {}) => {
    if (!engineerCapable({ role, roles })) throw new ApiError('FORBIDDEN', texts.forbidden);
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
  const numbers = (state, object) =>
    new Set(state.rows.filter((row) => row.obj === object.id).map((row) => String(row.number)));
  const externalIds = (state) => new Set(state.rows.map((row) => row.externalId).filter(Boolean));
  function nextId(state) {
    state.apartmentCounter ??= Math.max(
      0,
      ...state.rows.map((row) => Number(/^a(\d+)$/.exec(row.id)?.[1] || 0)),
    );
    let id;
    do id = `a${++state.apartmentCounter}`;
    while (state.rows.some((row) => row.id === id));
    return id;
  }
  // Команда фиксирует снимок, на котором пользователь видел форму/предпросмотр. Если данные
  // объекта изменились, запись не выполняется и успех не объявляется (в v8.12 один браузер,
  // конфликта не возникало; на сервере без этой проверки возможен ложный успех).
  function current(state, expectedRevision, text) {
    if (expectedRevision !== state.revision) throw new ApiError('CONFLICT', text);
  }
  function bump(state) {
    if (!Number.isSafeInteger(state.revision + 1))
      throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
    state.revision++;
  }
  function audit(state, text) {
    state.registryAudit = [
      { at: now().toISOString(), role: 'engineer', text },
      ...(state.registryAudit || []),
    ];
  }
  function row(state, object, input, externalId) {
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
  function importRows(rows) {
    if (!Array.isArray(rows) || rows.length > IMPORT_LIMIT)
      throw new ApiError('VALIDATION', 'За один раз можно импортировать до 20 000 строк');
    return rows.map((item) => {
      if (!item || typeof item !== 'object' || !Number.isSafeInteger(item.line))
        throw new ApiError('VALIDATION', 'Некорректная строка импорта');
      return { line: item.line, ...normalizeApartmentInput(item) };
    });
  }
  const fileName = (name) => {
    if (typeof name !== 'string' || !name.trim() || name.length > 255)
      throw new ApiError('VALIDATION', 'Укажите имя файла');
    return name.trim();
  };

  return {
    async suggestApartmentExternalId(request = {}) {
      authorize(request);
      const state = read();
      return {
        revision: state.revision,
        externalId: generateExternalId(externalIds(state), random),
      };
    },
    async createApartment(request = {}) {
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
        isExternalId(externalId) && !taken.has(externalId)
          ? externalId
          : generateExternalId(taken, random);
      const created = row(state, object, value, id);
      state.rows.push(created);
      bump(state);
      audit(state, `Добавлена квартира ${created.number} (${object.label}), внешний ID ${id}`);
      save(state);
      return {
        revision: state.revision,
        apartment: { id: created.id, number: created.number, externalId: id },
        message: texts.added(created.number, id),
      };
    },
    async previewApartmentImport(request = {}) {
      const object = authorize(request);
      const file = fileName(request.fileName);
      const state = read();
      const items = classifyImportRows(importRows(request.rows), numbers(state, object));
      return { revision: state.revision, fileName: file, items, counts: importCounts(items) };
    },
    async commitApartmentImport(request = {}) {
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
      const created = [];
      for (const item of items) {
        if (existing.has(item.number)) continue;
        const next = row(state, object, item, generateExternalId(taken, random));
        state.rows.push(next);
        existing.add(next.number);
        created.push({
          id: next.id,
          number: next.number,
          externalId: next.externalId,
          line: item.line,
        });
      }
      bump(state);
      audit(state, `Импортировано квартир из ${file}: ${created.length}`);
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
