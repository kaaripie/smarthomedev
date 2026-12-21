import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXTERNAL_ID_ALPHABET,
  addApartmentError,
  classifyImportRows,
  generateExternalId,
  importCounts,
  importRowsFromSheet,
  importTemplateSheets,
} from './apartment-rules.ts';
import { createApartmentMethods } from './apartment-server.ts';

class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const existing = new Set(['101', '040']);

test('форма «Добавить квартиру»: порядок и тексты ошибок', () => {
  const base = { number: '201', floor: '', section: '1', extra: '' };
  const cases = [
    [{ number: '  ' }, 'Укажите номер квартиры'],
    [{ section: '' }, 'Секция — целое число от 1 до 50'],
    [{ section: '0' }, 'Секция — целое число от 1 до 50'],
    [{ section: '1.5' }, 'Секция — целое число от 1 до 50'],
    [{ section: '51', number: '' }, 'Укажите номер квартиры'],
    [{ number: 'x'.repeat(81) }, 'Слишком длинное значение'],
    [{ extra: 'x'.repeat(201) }, 'Слишком длинное значение'],
    [{ floor: '201' }, 'Этаж — целое число от -10 до 200'],
    [{ floor: '-11' }, 'Этаж — целое число от -10 до 200'],
    [{ floor: '1e2' }, 'Этаж — целое число от -10 до 200'],
    [{ number: ' 101 ' }, 'Квартира 101 уже есть в объекте'],
    [{ number: '0101' }, ''],
    [{ floor: '-10', section: '50', extra: 'x'.repeat(200) }, ''],
  ];
  for (const [patch, message] of cases)
    assert.equal(
      addApartmentError({ ...base, ...patch }, existing),
      message,
      JSON.stringify(patch),
    );
});

test('строки импорта: заголовки, пустые строки, классификация как в v8.12', () => {
  const sheet = [
    { line: 1, values: ['Этаж', ' Номер_Квартиры ', 'ДОПОЛНИТЕЛЬНО'] },
    { line: 2, values: ['1', '040', ''] },
    { line: 3, values: ['', '', ''] },
    { line: 4, values: ['2', '041', 'Подъезд'] },
    { line: 5, values: ['x', '042', ''] },
    { line: 6, values: ['', '041', ''] },
    { line: 7, values: ['', '', 'только доп'] },
    { line: 9, values: ['', '043', 'x'.repeat(201)] },
  ];
  const rows = importRowsFromSheet(sheet);
  assert.deepEqual(
    rows.map((r) => r.line),
    [2, 4, 5, 6, 7, 9],
  );
  assert.equal(rows[0].section, '');
  const items = classifyImportRows(rows, existing);
  assert.deepEqual(
    items.map((i) => [i.line, i.status, i.error, i.section, i.selected]),
    [
      [2, 'exists', '', '1', false],
      [4, 'new', '', '1', true],
      [5, 'error', 'Этаж — целое число от -10 до 200', '1', false],
      [6, 'error', 'Повтор номера квартиры в файле', '1', false],
      [7, 'error', 'Не указан номер квартиры', '1', false],
      [9, 'error', 'Слишком длинное значение', '1', false],
    ],
  );
  assert.deepEqual(importCounts(items), { new: 1, exists: 1, error: 4 });
  // Номер строки с ошибкой этажа всё равно считается встреченным (как в v8.12).
  const again = classifyImportRows(
    [
      { line: 2, number: '7', floor: 'x', section: '' },
      { line: 3, number: '7', floor: '', section: '' },
    ],
    new Set(),
  );
  assert.deepEqual(
    again.map((i) => i.error),
    ['Этаж — целое число от -10 до 200', 'Повтор номера квартиры в файле'],
  );
});

test('ошибки листа', () => {
  assert.throws(() => importRowsFromSheet([]), { message: 'Книга пуста' });
  assert.throws(() => importRowsFromSheet([{ line: 1, values: ['Этаж'] }]), {
    message: 'Не найден столбец «Квартира». Используйте шаблон импорта',
  });
  assert.throws(
    () =>
      importRowsFromSheet([
        { line: 1, values: ['Квартира'] },
        { line: 2, values: [' '] },
      ]),
    {
      message: 'На первом листе нет заполненных строк квартир',
    },
  );
});

test('внешний ID: 8 символов алфавита, без повторов', () => {
  const taken = new Set(['AAAAAAAA']);
  const queue = [new Uint8Array(8), Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 40])];
  const id = generateExternalId(taken, () => queue.shift());
  assert.equal(id, 'BCDEFGHJ');
  assert.ok(taken.has(id));
  for (const ch of generateExternalId(new Set())) assert.ok(EXTERNAL_ID_ALPHABET.includes(ch));
});

test('шаблон импорта v8.12', () => {
  const [main, sample, help] = importTemplateSheets();
  assert.deepEqual(main.rows, [['Квартира', 'Этаж', 'Секция', 'Дополнительно']]);
  assert.deepEqual(main.textColumns, [0, 3]);
  assert.deepEqual(sample.rows.slice(1), [
    ['040', 1, 1, ''],
    ['041', 2, 2, 'Подъезд со двора'],
  ]);
  assert.equal(help.filter, false);
  assert.equal(help.rows.length, 8);
  assert.deepEqual(help.rows[6], [
    'Внешний ID',
    'Присваивается автоматически (8 символов) и не редактируется.',
  ]);
});

const ctx = Object.freeze({
  role: 'engineer',
  objectId: 'o1',
  objectLabel: 'Объект 1 · Демонстрационный объект',
});

function server() {
  let state = {
    revision: 3,
    rows: [
      { id: 'a1', obj: 'o1', number: '101', externalId: 'ZZZZZZZZ' },
      { id: 'a10', obj: 'o1', number: '040' },
    ],
  };
  const saved = [];
  let n = 0;
  const methods = createApartmentMethods({
    read: () => structuredClone(state),
    save: (next) => {
      state = structuredClone(next);
      saved.push(next);
    },
    ApiError,
    random: () => {
      const out = Uint8Array.from({ length: 8 }, (_, i) => (n + i) % 32);
      n += 8;
      return out;
    },
    now: () => new Date('2026-12-08T17:00:00Z'),
  });
  return { methods, saved, state: () => state };
}

test('сервер: только администратор и инженер', async () => {
  const { methods, saved } = server();
  for (const role of ['rp', 'tech', 'manager', 'developer', undefined])
    for (const name of [
      'suggestApartmentExternalId',
      'createApartment',
      'previewApartmentImport',
      'commitApartmentImport',
    ])
      await assert.rejects(
        methods[name]({ ...ctx, role, number: '1', fileName: 'a.xlsx', rows: [] }),
        {
          code: 'FORBIDDEN',
        },
      );
  assert.equal(saved.length, 0);
});

test('сервер: добавление квартиры', async () => {
  const s = server();
  const { externalId } = await s.methods.suggestApartmentExternalId({ ...ctx });
  assert.equal(externalId, 'ABCDEFGH');
  await assert.rejects(
    s.methods.createApartment({
      ...ctx,
      expectedRevision: s.state().revision,
      number: '101',
      section: '1',
    }),
    {
      code: 'VALIDATION',
      message: 'Квартира 101 уже есть в объекте',
    },
  );
  const result = await s.methods.createApartment({
    ...ctx,
    expectedRevision: s.state().revision,
    number: ' 007 ',
    floor: '-1',
    section: '2',
    extra: ' двор ',
    externalId,
  });
  assert.deepEqual(result, {
    revision: 4,
    apartment: { id: 'a11', number: '007', externalId: 'ABCDEFGH' },
    message: 'Квартира 007 добавлена · внешний ID ABCDEFGH',
  });
  assert.deepEqual(s.state().rows.at(-1), {
    id: 'a11',
    obj: 'o1',
    number: '007',
    floor: -1,
    section: 2,
    extra: 'двор',
    externalId: 'ABCDEFGH',
  });
  assert.deepEqual(s.state().registryAudit, [
    {
      at: '2026-12-08T17:00:00.000Z',
      role: 'engineer',
      text: 'Добавлена квартира 007 (Объект 1 · Демонстрационный объект), внешний ID ABCDEFGH',
    },
  ]);
  // Показанный ID уже занят — молча выдаётся новый; пустой этаж сохраняется как ''.
  const second = await s.methods.createApartment({
    ...ctx,
    expectedRevision: s.state().revision,
    number: '8',
    section: '1',
    externalId: 'ABCDEFGH',
  });
  assert.equal(second.apartment.externalId, 'JKLMNPQR');
  assert.equal(s.state().rows.at(-1).floor, '');
});

test('сервер: предпросмотр и импорт выбранных новых', async () => {
  const s = server();
  const rows = [
    { line: 2, number: '040', floor: '1', section: '1', extra: '' },
    { line: 3, number: '041', floor: '', section: '', extra: 'А' },
    { line: 4, number: '042', floor: '2', section: '1', extra: '' },
    { line: 5, number: '', floor: '', section: '', extra: '' },
  ];
  const preview = await s.methods.previewApartmentImport({
    ...ctx,
    expectedRevision: s.state().revision,
    fileName: 'Список.xlsx',
    rows,
  });
  assert.deepEqual(preview.counts, { new: 2, exists: 1, error: 1 });
  assert.equal(preview.fileName, 'Список.xlsx');
  assert.equal(s.saved.length, 0);
  await assert.rejects(
    s.methods.commitApartmentImport({
      ...ctx,
      expectedRevision: s.state().revision,
      fileName: 'Список.xlsx',
      rows: [rows[0], rows[3]],
    }),
    { message: 'Выберите новые квартиры' },
  );
  const result = await s.methods.commitApartmentImport({
    ...ctx,
    expectedRevision: s.state().revision,
    fileName: 'Список.xlsx',
    rows: [rows[1], rows[2]],
  });
  assert.equal(result.count, 2);
  assert.equal(result.message, 'Импортировано квартир: 2');
  assert.deepEqual(
    result.created.map((c) => [c.id, c.number, c.line]),
    [
      ['a11', '041', 3],
      ['a12', '042', 4],
    ],
  );
  const created = s.state().rows.slice(-2);
  assert.deepEqual(created[0], {
    id: 'a11',
    obj: 'o1',
    number: '041',
    floor: '',
    section: 1,
    extra: 'А',
    externalId: created[0].externalId,
  });
  assert.notEqual(created[0].externalId, created[1].externalId);
  assert.equal(s.state().registryAudit[0].text, 'Импортировано квартир из Список.xlsx: 2');
  // Повтор того же файла: всё уже существует.
  await assert.rejects(
    s.methods.commitApartmentImport({
      ...ctx,
      expectedRevision: s.state().revision,
      fileName: 'Список.xlsx',
      rows: [rows[1]],
    }),
    { message: 'Выберите новые квартиры' },
  );
  await assert.rejects(s.methods.previewApartmentImport({ ...ctx, fileName: ' ', rows }), {
    code: 'VALIDATION',
  });
  await assert.rejects(
    s.methods.previewApartmentImport({ ...ctx, fileName: 'a', rows: [{ number: '1' }] }),
    {
      code: 'VALIDATION',
    },
  );
});

test('сервер: устаревший снимок формы/предпросмотра не записывается и не объявляет успех', async () => {
  const s = server();
  const { revision } = await s.methods.suggestApartmentExternalId({ ...ctx });
  assert.equal(revision, 3);
  const rows = [{ line: 2, number: '900', floor: '', section: '', extra: '' }];
  const preview = await s.methods.previewApartmentImport({ ...ctx, fileName: 'a.xlsx', rows });
  assert.equal(preview.revision, 3);
  await s.methods.createApartment({
    ...ctx,
    expectedRevision: revision,
    number: '1',
    section: '1',
  });
  assert.equal(s.saved.length, 1);
  for (const missing of [undefined, null, '3', 2])
    await assert.rejects(
      s.methods.createApartment({ ...ctx, expectedRevision: missing, number: '2', section: '1' }),
      { code: 'CONFLICT', message: 'Данные изменились. Закройте форму и откройте её снова.' },
    );
  await assert.rejects(
    s.methods.commitApartmentImport({ ...ctx, expectedRevision: 3, fileName: 'a.xlsx', rows }),
    {
      code: 'CONFLICT',
      message: 'Данные изменились. Выберите файл снова для нового предпросмотра.',
    },
  );
  assert.equal(s.saved.length, 1);
  assert.equal(s.state().revision, 4);
  assert.ok(!s.state().rows.some((row) => row.number === '900' || row.number === '2'));
});

test('сервер: номер уникален в объекте, объект берётся только из доверенного контекста', async () => {
  const s = server();
  const other = { ...ctx, objectId: 'o2', objectLabel: 'Объект 2' };
  const result = await s.methods.createApartment({
    ...other,
    expectedRevision: 3,
    number: '101',
    section: '1',
  });
  assert.equal(s.state().rows.at(-1).obj, 'o2');
  assert.equal(
    result.message,
    `Квартира 101 добавлена · внешний ID ${result.apartment.externalId}`,
  );
  assert.match(
    s.state().registryAudit[0].text,
    /^Добавлена квартира 101 \(Объект 2\), внешний ID /,
  );
  const preview = await s.methods.previewApartmentImport({
    ...ctx,
    fileName: 'a.xlsx',
    rows: [{ line: 2, number: '101', floor: '', section: '', extra: '' }],
  });
  assert.equal(preview.items[0].status, 'exists');
  for (const scope of [{ objectId: '' }, { objectId: undefined }, { objectLabel: '' }])
    await assert.rejects(
      s.methods.createApartment({
        ...ctx,
        ...scope,
        expectedRevision: 4,
        number: '5',
        section: '1',
      }),
      { code: 'NOT_FOUND' },
    );
  assert.equal(s.saved.length, 1);
});
