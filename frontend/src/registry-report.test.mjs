import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REPORT_COLUMNS,
  buildApartmentReport,
  compareApartmentNumbers,
  reportBytes,
  reportAccess,
  reportClock,
} from './registry/report.ts';
import { createDemoApi } from './api/demo.ts';
import { createHttpApplicationApi } from './api/http-application.ts';
import { readZip } from './registry/zip-reader.ts';

const object = { id: 'o1', name: 'ЖК «Северный» · корпус 1' };
const now = new Date('2026-12-08T21:30:05Z');
const workers = [
  { id: 'w1', name: 'Наладчик 1' },
  { id: 'w2', name: 'Наладчик 2' },
];
const rows = [
  {
    id: 'a10',
    number: '10',
    floor: 1,
    section: 1,
    externalId: '0042',
    tpl: 't1',
    version: 2,
    templateLabel: 'Однокомнатная',
    kitKey: 'packed',
    kitLabel: 'Собран',
    worker: 'w1',
    workerLabel: 'Наладчик 1',
    shipped: true,
    shipdate: '2026-12-01',
    basis: 'Акт № 7',
    service: { id: 'SR-3', status: 'in_work', worker: 'w2' },
    snapshot: { positions: [{ code: 'P1' }, { code: 'P2', channels: [{}, {}, {}] }] },
    templateState: { key: 'applied', label: 'Применён', version: 2 },
  },
  {
    id: 'a2',
    number: '2',
    section: 2,
    additional: 'Б',
    kitKey: 'design',
    templateLabel: 'Не назначен',
    deviceFailures: { H1: { observed: 'Нет головного устройства' } },
    needsReassignment: true,
  },
  { id: 'a9', number: '9', floor: 3, section: 1, service: true, resident: true, shipped: true },
];

test('метка времени как toLocaleString ru-RU + UTC±HH:MM', () => {
  assert.deepEqual(reportClock(now, 180), {
    stamp: '09.12.2026, 00:30:05',
    zone: 'UTC+03:00',
    day: '2026-12-09',
    iso: '2026-12-08T21:30:05.000Z',
  });
  assert.equal(reportClock(now, -330).zone, 'UTC-05:30');
});

test('естественная сортировка номеров', () => {
  const sorted = ['10', '2', ' 1', '1а']
    .map((number) => ({ number }))
    .sort(compareApartmentNumbers);
  assert.deepEqual(
    sorted.map((r) => r.number),
    [' 1', '1а', '2', '10'],
  );
});

test('лист «Квартиры»: 24 колонки v8.12 без причины сохранения версии (Р-133) и значения', () => {
  const report = buildApartmentReport({
    rows,
    object,
    userName: 'Иванов И.',
    workers,
    stages: { design: 'Не готов к сборке' },
    now,
    offsetMinutes: 180,
  });
  assert.equal(report.filename, 'Квартиры-o1-2026-12-09.xlsx');
  assert.equal(report.message, 'Отчёт сохранён: 3 квартир · 09.12.2026, 00:30:05');
  const [header, r2, r9, r10] = report.sheets[0].rows;
  assert.equal(header.length, 24);
  assert.equal(header.includes('Причина сохранения версии'), false);
  assert.deepEqual(header, REPORT_COLUMNS);
  const stamp = '09.12.2026, 00:30:05 UTC+03:00';
  assert.deepEqual(r10, [
    stamp, 'o1', object.name, '0042', '10', 1, '', 1, 'Собран', 'Сервис', 'У застройщика',
    'Однокомнатная', 'v2', 'Применён', 'Наладчик 1', 'SR-3',
    'in_work', 'Наладчик 2', '2026-12-01', 'Акт № 7', 'Нет', '', 2, 4,
  ]); // prettier-ignore
  assert.deepEqual(r2.slice(3, 15), [
    '', '2', 2, 'Б', '', 'Не готов к сборке', 'Нет', 'Не отгружен', 'Не назначен', '',
    'Не назначен', 'Не назначен',
  ]); // prettier-ignore
  assert.deepEqual(r2.slice(15), [
    '', '', '', '', '', 'Да', 'Требует переназначения; Не пройдена проверка H1: Нет головного устройства', 0, 0,
  ]); // prettier-ignore
  assert.equal(r9[9], 'Сервис');
  assert.equal(r9[10], 'У жителя');
  assert.equal(r9[17], '');
});

test('серверные проекции имеют приоритет', () => {
  const [, row] = buildApartmentReport({
    rows: [
      {
        number: 5,
        section: 1,
        attentionReasons: ['Не пройдена проверка S1'],
        physicalCount: 7,
        logicalCount: 9,
        workCase: { kind: 'service', id: 'S-1', status: 'Новое', workerLabel: 'Пётр' },
        service: true,
      },
    ],
    object,
    now,
    offsetMinutes: 0,
  }).sheets[0].rows;
  assert.equal(row[4], '5');
  assert.deepEqual(row.slice(15, 18), ['S-1', 'Новое', 'Пётр']);
  assert.deepEqual(row.slice(20), ['Да', 'Не пройдена проверка S1', 7, 9]);
});

test('лист «Об отчёте» и состав без фильтров', () => {
  const report = buildApartmentReport({
    rows,
    object,
    userName: 'Иванов И.',
    now,
    offsetMinutes: 180,
  });
  const about = report.sheets[1];
  assert.equal(about.filter, false);
  assert.deepEqual(about.widths, [30, 100]);
  assert.deepEqual(about.rows, [
    ['Параметр', 'Значение'],
    ['Объект', object.name],
    ['ID объекта', 'o1'],
    ['Дата и время формирования', '09.12.2026, 00:30:05 UTC+03:00'],
    ['Дата снимка (ISO)', '2026-12-08T21:30:05.000Z'],
    ['Квартир в отчёте', 3],
    ['Состав отчёта', 'Все доступные квартиры объекта; вкладка, фильтры и галочки не ограничивают выгрузку.'],
    ['Пользователь', 'Иванов И.'],
    ['Сервис', 'Отдельный признак статуса комплекта; не меняет статус отгрузки.'],
  ]); // prettier-ignore
  assert.deepEqual(report.sheets[0].textColumns, [3, 4, 6]);
  assert.equal(report.sheets[0].widths.length, REPORT_COLUMNS.length);
  assert.equal(REPORT_COLUMNS.length, 24);
});

test('пустой список и итоговый файл xlsx', () => {
  const empty = buildApartmentReport({ rows: [], object, now, offsetMinutes: 180 });
  assert.equal(empty.message, 'Отчёт сохранён: 0 квартир · 09.12.2026, 00:30:05');
  assert.equal(empty.sheets[0].rows.length, 1);
  const files = readZip(
    reportBytes(buildApartmentReport({ rows, object, now, offsetMinutes: 180 })),
  );
  const sheet = files.get('xl/worksheets/sheet1.xml');
  assert.match(sheet, /<autoFilter ref="A1:X4"\/>/);
  assert.match(sheet, /<c r="D4" s="2" t="inlineStr"><is><t xml:space="preserve">0042</);
  assert.match(files.get('xl/workbook.xml'), /name="Квартиры".*name="Об отчёте"/);
});

test('ошибки входа', () => {
  assert.throws(() => buildApartmentReport({ rows: null, object }), TypeError);
  assert.throws(() => buildApartmentReport({ rows: [], object: {} }), TypeError);
});

test('наладчик: только переданная сервером проекция этого объекта, без догрузки квартир', () => {
  const dto = {
    objectId: object.id,
    objectLabel: object.name,
    apiMode: 'http',
    session: { role: 'tech', actorId: 'w1' },
    rows: [
      { id: 'a1', number: '001', obj: object.id, worker: 'w2', tpl: 't1', version: 1 },
      { id: 'a8', number: '008', worker: 'w1' },
    ],
  };
  assert.equal(reportAccess(dto, 'engineer').visible, false);
  assert.equal(
    reportAccess({ ...dto, capabilities: { tech: { report: false } } }, 'tech').visible,
    false,
  );
  assert.equal(reportAccess(dto, 'tech').visible, true);
  const exportRows = (rows) =>
    buildApartmentReport({
      rows,
      object,
      workers: [{ id: 'w2', obj: 'other', name: 'Чужой сотрудник' }],
      templates: [{ id: 't1', obj: 'other', version: 1, positions: [{ code: 'S1' }] }],
    }).sheets[0].rows.slice(1);
  const sent = exportRows(dto.rows);
  assert.deepEqual(
    sent.map((row) => row[4]),
    ['001', '008'],
  );
  assert.equal(sent[0][14], 'Не назначен');
  assert.equal(sent[0][22], 0);
  for (const foreign of [
    { obj: 'other' },
    { objectId: 'other' },
    { obj: object.id, objectId: 'other' },
  ]) {
    const mixed = [...dto.rows, { id: 'foreign', number: 'hidden', ...foreign }];
    assert.equal(reportAccess({ ...dto, rows: mixed }, 'tech').visible, false);
    assert.throws(() => exportRows(mixed), /принадлежность/);
  }
});

test('доступность отчёта: только серверный объект и роли с полной проекцией строк', async () => {
  const registry = { objectId: 'o7', objectLabel: 'ЖК Север', rows: [] };
  // v8.12 apartments(): «Сохранить отчёт» у обеих сторон (застройщику — его отгруженные строки).
  for (const role of ['engineer', 'rp', 'admin', 'tech', 'manager'])
    assert.deepEqual(reportAccess(registry, role), {
      visible: true,
      object: { id: 'o7', name: 'ЖК Север' },
    });
  for (const role of ['developer', 'dev', undefined, 'unknown'])
    assert.equal(reportAccess(registry, role).visible, false);
  assert.equal(reportAccess({ objectLabel: 'ЖК Север' }, 'engineer').visible, false);
  assert.equal(reportAccess({ objectId: 'o7', objectLabel: ' ' }, 'engineer').visible, false);
  assert.equal(reportAccess(null, 'engineer').visible, false);
  const memory = new Map();
  const storage = {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, String(value)),
    removeItem: (key) => memory.delete(key),
  };
  const demo = await createDemoApi(storage).getRegistry();
  assert.deepEqual(reportAccess(demo, 'engineer').object, {
    id: 'o1',
    name: 'Объект 1 · Демонстрационный объект',
  });
});

test('HTTP: отчёт наладчика использует только /registry; без обхода пагинации и без демоданных', async () => {
  const calls = [];
  const api = createHttpApplicationApi({
    fetchImpl: async (url) => {
      calls.push(url);
      return Response.json({
        session: {
          role: 'tech',
          actorId: 'w1',
          displayName: 'Наладчик объекта',
          csrfToken: 'test',
        },
        revision: 1,
        objectId: 'o-test',
        objectLabel: 'Разрешённый объект',
        rows: [{ id: 'single', number: '007', obj: 'o-test', worker: 'w2' }],
        templates: [],
        workers: [{ id: 'w1', name: 'Наладчик объекта' }],
        roles: { tech: 'Наладчик' },
        stages: {},
        capabilities: { tech: { template: false, worker: false } },
      });
    },
  });
  const registry = await api.getRegistry();
  const access = reportAccess(registry, registry.session.role);
  assert.equal(access.visible, true);
  const report = buildApartmentReport({
    ...registry,
    object: access.object,
    userName: registry.session.displayName,
  });
  assert.deepEqual(
    report.sheets[0].rows.slice(1).map((row) => row.slice(1, 5)),
    [['o-test', 'Разрешённый объект', '', '007']],
  );
  assert.equal(report.count, 1);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /\/registry$/);
});
