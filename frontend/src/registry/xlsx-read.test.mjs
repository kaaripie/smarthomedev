import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { crc32, xlsxBytes } from './xlsx.mjs';
import { readXlsxZip, xlsxRows } from './xlsx-read.mjs';
import { importTemplateSheets } from './apartment-rules.mjs';

const enc = new TextEncoder();

// ZIP с deflate (как сохраняет Excel), с возможностью испортить запись.
function zip(entries, { method = 8, flags = 0x800, corrupt = false, truncate = 0 } = {}) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [filename, text] of entries) {
    const name = enc.encode(filename);
    const data = enc.encode(text);
    const packed = method === 8 ? new Uint8Array(deflateRawSync(data)) : data;
    const crc = crc32(data) ^ (corrupt ? 1 : 0);
    const head = new Uint8Array(30 + name.length);
    const v = new DataView(head.buffer);
    v.setUint32(0, 0x04034b50, true);
    v.setUint16(8, method, true);
    v.setUint32(18, packed.length, true);
    v.setUint32(22, data.length, true);
    v.setUint16(26, name.length, true);
    head.set(name, 30);
    local.push(head, packed);
    const dir = new Uint8Array(46 + name.length);
    const w = new DataView(dir.buffer);
    w.setUint32(0, 0x02014b50, true);
    w.setUint16(8, flags, true);
    w.setUint16(10, method, true);
    w.setUint32(16, crc >>> 0, true);
    w.setUint32(20, packed.length, true);
    w.setUint32(24, data.length, true);
    w.setUint16(28, name.length, true);
    w.setUint32(42, offset, true);
    dir.set(name, 46);
    central.push(dir);
    offset += head.length + packed.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true);
  v.setUint16(8, entries.length, true);
  v.setUint16(10, entries.length, true);
  v.setUint32(12, size, true);
  v.setUint32(16, offset + truncate, true);
  const parts = [...local, ...central, end];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const book = (sheet, extra = []) => [
  [
    'xl/workbook.xml',
    '<?xml version="1.0"?><x:workbook xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><x:sheets><x:sheet name="Данные" sheetId="3" rel:id="rId7"/></x:sheets></x:workbook>',
  ],
  [
    'xl/_rels/workbook.xml.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Target="/xl/worksheets/../worksheets/data.xml"/></Relationships>',
  ],
  [
    'xl/sharedStrings.xml',
    '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Номер_квартиры</t></si><si><r><t>Ё</t></r><r><t>таж</t></r></si><si><t xml:space="preserve"> Подъезд &amp; двор </t></si></sst>',
  ],
  [
    'xl/styles.xml',
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts><numFmt numFmtId="164" formatCode="000"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>',
  ],
  ['xl/worksheets/data.xml', sheet],
  ['docProps/thumbnail.jpeg', 'binary'],
  ...extra,
];
const sheet = (rows) =>
  `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;

test('deflate, общие строки, формат 000, пути и пропуск колонок дальше 100-й', async () => {
  const rows = await xlsxRows(
    zip(
      book(
        sheet(
          '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
            '<row r="4"><c r="A4" s="1"><v>7</v></c><c r="B4"><v>-2</v></c><c r="C4" t="s"><v>2</v></c><c r="CV4" t="inlineStr"><is><t>z</t></is></c><c r="CW4"><v>9</v></c></row>',
        ),
      ),
    ),
  );
  assert.deepEqual(rows[0], { line: 1, values: ['Номер_квартиры', 'Ётаж'] });
  assert.equal(rows[1].line, 4);
  assert.deepEqual(rows[1].values.slice(0, 3), ['007', '-2', 'Подъезд & двор']);
  assert.equal(rows[1].values[99], 'z');
  assert.equal(rows[1].values.length, 100);
});

test('собственный писатель и шаблон импорта читаются обратно', async () => {
  const [first] = importTemplateSheets();
  const rows = await xlsxRows(xlsxBytes([{ ...first, rows: [...first.rows, ['040', 1, 1, 'А']] }]));
  assert.deepEqual(rows, [
    { line: 1, values: ['Квартира', 'Этаж', 'Секция', 'Дополнительно'] },
    { line: 2, values: ['040', '1', '1', 'А'] },
  ]);
});

test('тексты ошибок v8.12', async () => {
  const cases = [
    [new Uint8Array(10), 'Файл не является корректной книгой .xlsx'],
    [zip(book(sheet('')), { flags: 1 }), 'Снимите пароль с книги перед импортом'],
    [zip(book(sheet('')), { corrupt: true }), 'Повреждены данные книги'],
    [zip(book(sheet('')), { truncate: 5 }), 'Повреждена структура книги'],
    [zip([['xl/workbook.xml', '<workbook><sheets/></workbook>']]), 'В книге нет листов'],
    [
      zip([
        ['xl/workbook.xml', '<workbook xmlns:r="R"><sheets><sheet r:id="x"/></sheets></workbook>'],
        ['xl/_rels/workbook.xml.rels', '<Relationships/>'],
      ]),
      'Не найден первый лист',
    ],
    [zip(book('<worksheet><row>')), 'Повреждена XML-структура книги'],
    [
      zip(book(sheet('<row r="1"><c r="A1"><v>1</v></c></row>'.repeat(20002)))),
      'За один раз можно импортировать до 20 000 строк',
    ],
  ];
  for (const [bytes, message] of cases) await assert.rejects(xlsxRows(bytes), { message });
  await assert.rejects(readXlsxZip(zip(book(sheet('')), { method: 12 })), {
    message: 'Пересохраните книгу в формате .xlsx',
  });
});
