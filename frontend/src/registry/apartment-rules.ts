import type { Row } from '../types/domain.ts';

/** Поля формы/строки файла импорта до нормализации. */
export interface ApartmentInput {
  number?: unknown;
  floor?: unknown;
  section?: unknown;
  extra?: unknown;
}

/** Строка файла импорта (номер строки листа и значения ячеек). */
export interface ImportRowInput extends ApartmentInput {
  line?: number;
}

/** Строка первого листа книги (xlsxRows). */
export interface SheetRow {
  line: number;
  values: unknown[];
}
// UC-02: правила добавления и импорта квартир (v8.12 commitAddApartment, readApartmentFile,
// confirmApartmentImport, downloadApartmentTemplate, genExternalId). Общие для клиента и сервера.
export const EXTERNAL_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const IMPORT_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const IMPORT_ACCEPT =
  '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const IMPORT_TEMPLATE_FILENAME = 'Шаблон-импорта-квартир.xlsx';

export const texts = Object.freeze({
  staleForm: 'Данные изменились. Закройте форму и откройте её снова.',
  stalePreview: 'Данные изменились. Выберите файл снова для нового предпросмотра.',
  noNumberAdd: 'Укажите номер квартиры',
  noNumberImport: 'Не указан номер квартиры',
  section: 'Секция — целое число от 1 до 50',
  tooLong: 'Слишком длинное значение',
  duplicateInFile: 'Повтор номера квартиры в файле',
  floor: 'Этаж — целое число от -10 до 200',
  exists: (number: string) => `Квартира ${number} уже есть в объекте`,
  notXlsx: 'Выберите книгу .xlsx',
  tooBig: 'Размер файла должен быть не больше 10 МБ',
  emptyBook: 'Книга пуста',
  noNumberColumn: 'Не найден столбец «Квартира». Используйте шаблон импорта',
  noRows: 'На первом листе нет заполненных строк квартир',
  unreadable: 'Не удалось прочитать книгу',
  selectNew: 'Выберите новые квартиры',
  imported: (count: number) => `Импортировано квартир: ${count}`,
  added: (number: string, externalId: string) =>
    `Квартира ${number} добавлена · внешний ID ${externalId}`,
  addedWithTemplate: (number: string, externalId: string, template: string) =>
    `Квартира ${number} добавлена · внешний ID ${externalId} · шаблон ${template}`,
  templateUnavailable: 'Шаблон больше нельзя назначить. Закройте форму и откройте её снова.',
  templateSaved: 'Шаблон импорта сохранён',
  forbidden: 'Нет права на операцию',
});

const str = (value: unknown) => String(value ?? '').trim();
const sectionOk = (raw: string) => /^\d+$/.test(raw) && Number(raw) >= 1 && Number(raw) <= 50;
const floorOk = (raw: string) =>
  !raw || (/^-?\d+$/.test(raw) && Number(raw) >= -10 && Number(raw) <= 200);

// Нормализация ввода формы/строки файла: строки обрезаются, пустая секция в импорте → «1».
export function normalizeApartmentInput(input: ApartmentInput = {}, { defaultSection = '' } = {}) {
  return {
    number: str(input.number),
    floor: str(input.floor),
    section: str(input.section) || defaultSection,
    extra: str(input.extra),
  };
}

// Первая ошибка формы «Добавить квартиру» в порядке v8.12.
export function addApartmentError(input: ApartmentInput, existingNumbers: Set<string>) {
  const { number, floor, section, extra } = normalizeApartmentInput(input);
  if (!number) return texts.noNumberAdd;
  if (!sectionOk(section)) return texts.section;
  if (number.length > 80 || extra.length > 200) return texts.tooLong;
  if (!floorOk(floor)) return texts.floor;
  if (existingNumbers.has(number)) return texts.exists(number);
  return '';
}

// Классификация строк файла импорта (как readApartmentFile v8.12). rows: [{ line, number, floor,
// section, extra }] со строковыми значениями. Номер сравнивается как текст (ведущие нули значимы).
export function classifyImportRows(rows: ImportRowInput[], existingNumbers: Set<string>) {
  const seen = new Set<string>();
  return rows.map((row) => {
    const { number, floor, section, extra } = normalizeApartmentInput(row, { defaultSection: '1' });
    let error = '';
    if (!number) error = texts.noNumberImport;
    else if (!sectionOk(section)) error = texts.section;
    else if (number.length > 80 || extra.length > 200) error = texts.tooLong;
    else if (seen.has(number)) error = texts.duplicateInFile;
    else if (!floorOk(floor)) error = texts.floor;
    seen.add(number);
    const status = error ? 'error' : existingNumbers.has(number) ? 'exists' : 'new';
    return {
      line: row.line,
      number,
      floor,
      section,
      extra,
      status,
      error,
      selected: status === 'new',
    };
  });
}

export const importCounts = (items: Array<{ status: string }>) => ({
  new: items.filter((item) => item.status === 'new').length,
  exists: items.filter((item) => item.status === 'exists').length,
  error: items.filter((item) => item.status === 'error').length,
});

const clean = (value: unknown) =>
  String(value || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[\s_]+/g, ' ')
    .trim();

// Строки первого листа (xlsxRows) → строки импорта. Ошибки — тексты v8.12.
export function importRowsFromSheet(sheetRows: SheetRow[]) {
  const [header, ...rows] = sheetRows;
  if (!header) throw new Error(texts.emptyBook);
  const names = header.values.map(clean);
  const find = (options: string[]) => names.findIndex((name) => options.includes(name));
  const cols = {
    number: find(['квартира', 'номер', 'номер квартиры']),
    extra: find(['дополнительно']),
    section: find(['секция']),
    floor: find(['этаж']),
  };
  if (cols.number < 0) throw new Error(texts.noNumberColumn);
  const out: Array<{
    line: number;
    number: string;
    floor: string;
    section: string;
    extra: string;
  }> = [];
  for (const row of rows) {
    if (!row.values.some((value) => String(value || '').trim())) continue;
    const get = (key: keyof typeof cols) => (cols[key] >= 0 ? str(row.values[cols[key]]) : '');
    out.push({
      line: row.line,
      number: get('number'),
      floor: get('floor'),
      section: get('section'),
      extra: get('extra'),
    });
  }
  if (!out.length) throw new Error(texts.noRows);
  return out;
}

// Внешний ID: 8 символов алфавита без похожих символов, уникален среди taken.
export function generateExternalId(
  taken: Set<string>,
  random: (n: number) => ArrayLike<number> = defaultRandom,
) {
  for (let attempt = 0; attempt < 1000; attempt++) {
    const bytes = random(8);
    const id = Array.from(bytes, (x) => EXTERNAL_ID_ALPHABET[x % EXTERNAL_ID_ALPHABET.length]).join(
      '',
    );
    if (!taken.has(id)) {
      taken.add(id);
      return id;
    }
  }
  throw new Error('Не удалось сформировать внешний ID');
}
function defaultRandom(n: number) {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}
export const isExternalId = (value: unknown) =>
  typeof value === 'string' && new RegExp(`^[${EXTERNAL_ID_ALPHABET}]{8}$`).test(value);

export function importTemplateSheets() {
  const header = ['Квартира', 'Этаж', 'Секция', 'Дополнительно'];
  return [
    { name: 'Квартиры', rows: [header], textColumns: [0, 3], widths: [20, 12, 12, 40] },
    {
      name: 'Пример заполнения',
      rows: [header, ['040', 1, 1, ''], ['041', 2, 2, 'Подъезд со двора']],
      textColumns: [0, 3],
      widths: [20, 12, 12, 40],
    },
    {
      name: 'Инструкция',
      filter: false,
      rows: [
        ['Поле / правило', 'Описание'],
        [
          'Заполнение',
          'Заполните первый лист «Квартиры». Примеры на отдельном листе не импортируются.',
        ],
        [
          'Квартира',
          'Обязательное поле, уникальное в объекте. Текстовый формат сохраняет ведущие нули.',
        ],
        ['Этаж', 'Необязательное целое число от -10 до 200.'],
        [
          'Секция',
          'Целое число от 1 до 50. Если колонка отсутствует или ячейка пуста, используется 1.',
        ],
        [
          'Дополнительно',
          'Необязательный текст до 200 символов; редактируется инженером в параметрах квартиры.',
        ],
        ['Внешний ID', 'Присваивается автоматически (8 символов) и не редактируется.'],
        ['Повторный импорт', 'Существующие квартиры и их статусы не перезаписываются.'],
      ],
      widths: [28, 110],
    },
  ];
}

// Схема квартиры, созданной добавлением/импортом (для проверки сохранённого состояния эмулятора).
export function isCreatedApartment(row: Row) {
  return Boolean(
    row &&
      typeof row.id === 'string' &&
      /^a\d+$/.test(row.id) &&
      typeof row.number === 'string' &&
      row.number === row.number.trim() &&
      row.number.length >= 1 &&
      row.number.length <= 80 &&
      Number.isInteger(row.section) &&
      (row.section as number) >= 1 &&
      (row.section as number) <= 50 &&
      (row.floor === '' ||
        (Number.isInteger(row.floor) &&
          (row.floor as number) >= -10 &&
          (row.floor as number) <= 200)) &&
      typeof row.extra === 'string' &&
      row.extra.length <= 200 &&
      isExternalId(row.externalId),
  );
}
