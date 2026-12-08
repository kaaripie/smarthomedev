import test from 'node:test';
import assert from 'node:assert/strict';
import { colName, crc32, xlsxBytes, xmlEscape, zipStored } from './registry/xlsx.mjs';
import { readZip } from './registry/zip-reader.mjs';

test('crc32 совпадает с эталоном', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('colName и xmlEscape', () => {
  assert.deepEqual([1, 26, 27, 52, 703].map(colName), ['A', 'Z', 'AA', 'AZ', 'AAA']);
  assert.equal(xmlEscape(`a&<>"'\u0001b`), 'a&amp;&lt;&gt;&quot;&apos;b');
  assert.equal(xmlEscape(null), '');
});

test('zipStored читается обратно с кириллическими именами', () => {
  const files = readZip(
    zipStored([
      ['а.txt', 'привет'],
      ['b.bin', new Uint8Array([1, 2])],
    ]),
  );
  assert.equal(files.get('а.txt'), 'привет');
  assert.equal(files.size, 2);
});

test('текст с префиксом формулы остаётся строкой; пакет не содержит макросов или внешних ссылок', () => {
  const files = readZip(xlsxBytes([{ name: 'Данные', rows: [['Текст'], ['=1+1'], ['@SUM(1)']] }]));
  assert.deepEqual([...files.keys()].sort(), [
    '[Content_Types].xml',
    '_rels/.rels',
    'xl/_rels/workbook.xml.rels',
    'xl/styles.xml',
    'xl/workbook.xml',
    'xl/worksheets/sheet1.xml',
  ]);
  for (const xml of files.values())
    assert.doesNotMatch(xml, /<f(?:\s|>)|macroEnabled|vbaProject|TargetMode="External"/i);
  assert.match(
    files.get('xl/worksheets/sheet1.xml'),
    /t="inlineStr"><is><t xml:space="preserve">=1\+1</,
  );
});

test('xlsxBytes: листы, стили, текстовые колонки, автофильтр, закрепление', () => {
  const files = readZip(
    xlsxBytes([
      {
        name: 'Лист <1>',
        rows: [
          ['A', 'B'],
          ['007', 5],
        ],
        textColumns: [0],
        widths: [10],
      },
      { name: 'Пустой', rows: [], filter: false },
    ]),
  );
  assert.match(files.get('xl/workbook.xml'), /name="Лист &lt;1&gt;" sheetId="1"/);
  const s1 = files.get('xl/worksheets/sheet1.xml');
  assert.match(s1, /<dimension ref="A1:B2"\/>/);
  assert.match(s1, /<col min="1" max="1" width="10" customWidth="1" style="2"\/>/);
  assert.match(s1, /<col min="2" max="2" width="22" customWidth="1" \/>/);
  assert.match(s1, /<c r="A1" s="1" t="inlineStr">/);
  assert.match(s1, /<c r="A2" s="2" t="inlineStr"><is><t xml:space="preserve">007<\/t>/);
  assert.match(s1, /<c r="B2" s="0"><v>5<\/v><\/c>/);
  assert.match(s1, /state="frozen"/);
  assert.match(s1, /<autoFilter ref="A1:B2"\/>/);
  const s2 = files.get('xl/worksheets/sheet2.xml');
  assert.doesNotMatch(s2, /autoFilter/);
  assert.match(s2, /<dimension ref="A1:A1"\/>/);
  assert.match(files.get('[Content_Types].xml'), /sheet2\.xml/);
  assert.match(files.get('xl/_rels/workbook.xml.rels'), /Id="rId3"[^>]*styles/);
});
