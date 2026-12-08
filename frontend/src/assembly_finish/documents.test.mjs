import test from 'node:test';
import assert from 'node:assert/strict';
import { pdfChunks, sealPageSize, wrapChars, wrapWords } from './kit-pdf.mjs';
import { kitDocumentModel, PROCEDURE, sealModel } from './kit-document.mjs';
import { finishDemoState } from './test-fixtures.mjs';

const text = (chunks) =>
  chunks.map((c) => (typeof c === 'string' ? c : new TextDecoder('latin1').decode(c))).join('');

test('PDF: по странице на изображение, корректный xref и размер страницы', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const pdf = text(
    pdfChunks([
      { width: 10, height: 20, jpeg },
      { width: 10, height: 20, jpeg },
    ]),
  );
  assert.match(pdf, /^%PDF-1\.4/);
  assert.match(pdf, /\/Count 2 \/Kids \[3 0 R 6 0 R\]/);
  assert.match(pdf, /\/MediaBox \[0 0 595\.28 841\.89\]/);
  assert.match(pdf, /%%EOF$/);
  const start = Number(pdf.match(/startxref\n(\d+)/)[1]);
  assert.equal(pdf.slice(start, start + 4), 'xref');
});

test('пломба: ширина 100 мм, высота пропорциональна изображению', () => {
  assert.deepEqual(sealPageSize(1200, 600), [283.46, 141.73]);
});

test('переносы строк', () => {
  const m = (s) => s.length;
  assert.deepEqual(wrapChars('abcdef', m, 4), ['abcd', 'ef']);
  assert.deepEqual(wrapWords('aa bb cc', m, 5), ['aa bb ', 'cc ']);
});

test('строки пломбы и документа — из текущих данных квартиры, тексты эталона', () => {
  const state = finishDemoState();
  state.objects = [{ id: 'o1', name: 'ЖК «Тестовый», корпус 1', address: 'Речная наб., 12' }];
  const row = state.rows.find((r) => r.id === 'a3');
  // Штатный сид v8.12 (IC6) содержит план с метками; здесь проверяется ветка «метки не заданы».
  delete row.snapshot.pins;
  const seal = sealModel(state, row);
  assert.equal(seal.title, 'КОМПЛЕКТ УМНОЙ КВАРТИРЫ');
  assert.deepEqual(seal.lines, [
    'ЖК «Тестовый», корпус 1',
    'Речная наб., 12',
    'Квартира 201 · KIT-201',
    'Физических приборов: 3',
    'Сборщик: Наладчик 1',
  ]);
  assert.equal(seal.fileName, 'KIT-201-seal.pdf');
  const doc = kitDocumentModel(state, row);
  assert.equal(doc.meta[2], 'Квартира 201 · этаж 2 · секция 1');
  assert.equal(doc.composition.total, 'Итого физических приборов (позиций в коробке): 3');
  assert.deepEqual(doc.layout.missing, ['H1', 'S1', 'Ws1']);
  assert.equal(
    doc.layout.demoNote,
    'Демонстрационная схема из прототипа — не рабочий монтажный план.',
  );
  assert.deepEqual(doc.procedure.lines, PROCEDURE);
  assert.equal(doc.codes.rows.find((r) => r[0] === 'H1')[4], 'SN-H1');
  assert.equal(doc.codes.rows.find((r) => r[0] === 'Ws1')[4], '—');
});
