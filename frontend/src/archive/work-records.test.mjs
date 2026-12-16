import assert from 'node:assert/strict';
import test from 'node:test';
import {
  collectWorkRecords,
  workArchiveView,
  archiveResponseMatches,
  filterWorkRecords,
  isWorkClosed,
  workColumns,
} from './work-records.ts';
import { workArchiveBytes } from './work-report.ts';
import { readXlsxZip } from '../registry/xlsx-read.ts';
import { createApplicationApi } from '../api/application.ts';
import { freshCabinetState, initialRegistryState } from '../demo/initial-state.ts';
import { storeKitState } from '../api/kit-lifecycle.ts';

const make = () => initialRegistryState();
const session = (role) => ({ role, actorId: role, objectIds: ['o1'] });
test('архив работ: границы роли, объекта и квартиры одинаковы для списка и экспорта', async () => {
  const s = make();
  for (const role of ['admin', 'rp', 'engineer', 'dev']) {
    const actor = session(role),
      d = workArchiveView(s, actor, 'o1', 'a6', Error);
    assert.equal(archiveResponseMatches(d, { objectId: 'o1', rowId: 'a6' }, actor), true);
    // Р-130: в «Работах» только сервис.
    assert.ok(d.records.every((r) => r.mode === 'Сервис'));
    assert.ok(d.records.every((r) => r.rowId === 'a6' && r.objectId === 'o1'));
    const selected = filterWorkRecords(d.records, {
      from: '2026-11-15',
      to: '2026-11-20',
      mode: 'Сервис',
      author: d.records.find((r) => r.id === 'SRV-101').author,
      outcome: 'Выполнена',
    });
    assert.deepEqual(
      selected.map((r) => r.id),
      ['SRV-101'],
    );
    const xml = (await readXlsxZip(workArchiveBytes(selected))).get('xl/worksheets/sheet1.xml');
    assert.match(xml, /SRV-101/);
    assert.doesNotMatch(xml, /SRV-102/);
  }
  for (const role of ['tech', 'manager'])
    assert.throws(() => workArchiveView(s, session(role), 'o1', undefined, Error));
  assert.throws(() => workArchiveView(s, session('dev'), 'o1', 'a3', Error));
  assert.throws(() => workArchiveView(s, session('rp'), 'o2', undefined, Error));
  const all = workArchiveView(s, session('rp'), 'o1', undefined, Error);
  for (const bad of [
    { ...all, actorId: 'other' },
    { ...all, records: [...all.records, ...all.records] },
    { ...all, records: [{ ...all.records[0], hidden: true }] },
    { ...all, records: [{ ...all.records[0], mode: 'Доработка' }] },
  ])
    assert.equal(archiveResponseMatches(bad, { objectId: 'o1' }, session(bad.role)), false);
});
test('одна строка на эпизод; пауза, смена исполнителя и решение по версии; после итога снимок неизменен', () => {
  const s = make();
  let saved = collectWorkRecords(s);
  assert.equal(saved.filter((x) => x.id === 'SRV-103').length, 1);
  const service = s.services.find((x) => x.id === 'SRV-103');
  service.workerChanges = [{ from: 'w1', to: 'w2', by: 'rp', at: '2026-12-01T10:00:00Z' }];
  service.pauses = [
    {
      at: '2026-12-01T10:00:00Z',
      until: '2026-12-01T10:30:00Z',
      by: 'w2',
      reason: 'Нет оборудования',
    },
  ];
  const row = s.rows.find((x) => x.id === service.apt);
  row.versionDecisions = [
    {
      episodeId: service.id,
      choice: 'keep',
      fromVersion: 1,
      version: 2,
      by: 'engineer',
      at: '2026-12-01T09:00:00Z',
    },
  ];
  service.status = 'Завершена';
  service.completedAt = '2026-12-02T10:00:00Z';
  saved = collectWorkRecords(s, saved);
  const result = saved.find((x) => x.id === service.id);
  assert.match(result.versions, /До: v1 · Предложена: v2 · После: v1 · Оставлена/);
  assert.match(result.pauses, /30 мин/);
  assert.match(result.workers, /→/);
  service.problem = 'Другой текст';
  row.versionDecisions = [];
  s.services = [];
  assert.deepEqual(
    collectWorkRecords(s, saved).find((x) => x.id === service.id),
    result,
  );
});
test('демо-команды атомарно дополняют архив, запрос не записывает состояние', async () => {
  const data = new Map(),
    storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  const key = 'smarthome-sdds-registry-v1';
  storeKitState(storage, key, make(), { replace: true });
  const api = await createApplicationApi({ mode: 'demo', storage });
  await api.switchDemoAccount({ actorId: 'engineer' });
  const input = { objectId: 'o1', rowId: 'a6' };
  const before = data.get(key);
  await api.getWorkArchive(input);
  assert.equal(data.get(key), before);
  // Р-131: сервис начинается «Вернуть в работу» К9; итог в «Работах» один – «Выполнена».
  const back = await api.returnToWork({
    ...input,
    reason: 'Проверить',
    workerId: 'w2',
    stage: 'tests',
    expectedRevision: (await api.getRegistry({ objectId: 'o1' })).revision,
  });
  const record = () => JSON.parse(data.get(key)).workArchive.filter((x) => x.id === back.serviceId);
  assert.equal(record().length, 1);
  assert.deepEqual([record()[0].outcome, record()[0].status], ['Открыта', 'В работе']);
  for (const column of ['place', 'decision', 'types'])
    assert.equal(Object.hasOwn(record()[0], column), false, column);
  await api.switchDemoAccount({ actorId: 'dev' });
  assert.ok((await api.getWorkArchive(input)).records.every((r) => r.mode === 'Сервис'));
  await api.switchDemoAccount({ actorId: 'w1' });
  await assert.rejects(api.getWorkArchive(input), { code: 'FORBIDDEN' });
});
test('статус работы: открыта только «Открыта», подписи выгрузки совпадают с таблицей', () => {
  const records = collectWorkRecords(make());
  const byId = Object.fromEntries(records.map((r) => [r.id, r]));
  assert.equal(isWorkClosed(byId['SRV-103']), false);
  assert.equal(isWorkClosed(byId['SRV-101']), true);
  // Р-131: заявок, отклонения и отзыва нет – в сиде их записей нет.
  assert.equal(byId['SRV-102'], undefined);
  assert.equal(
    byId['SRV-101'].workList,
    'Сценарий перенастроен, связанные проверки пройдены повторно.',
  );
  assert.equal(Object.hasOwn(byId['SRV-101'], 'place'), false);
  for (const [key, label] of Object.entries({
    mode: 'Тип',
    status: 'Статус',
    outcome: 'Итог',
    basis: 'Основание',
    workList: 'Фактический объём',
  }))
    assert.equal(workColumns[key], label);
  for (const key of ['place', 'decision', 'types'])
    assert.equal(Object.hasOwn(workColumns, key), false);
});
test('статус работы – как в карточке, без нормализации; закрытая запись хранит свой статус', () => {
  const s = freshCabinetState();
  const byId = () => Object.fromEntries(collectWorkRecords(s).map((r) => [r.id, r]));
  let records = byId();
  // Статусы как у сборки (Р-131): «В работе» / «Приостановлен»; сид 501 – на паузе.
  assert.deepEqual(
    ['SRV-101', 'SRV-103'].map((id) => [records[id].status, records[id].outcome]),
    [
      ['Завершена', 'Выполнена'],
      ['Приостановлен', 'Открыта'],
    ],
  );
  assert.equal(records['SRV-103'].finished, '');
  const a9 = s.rows.find((r) => r.id === 'a9');
  a9.paused = false;
  assert.equal(byId()['SRV-103'].status, 'В работе');
  assert.deepEqual(
    filterWorkRecords(collectWorkRecords(s), { status: 'В работе' }).map((r) => r.id),
    ['SRV-103'],
  );
  // Запись, сохранённая до столбца «Статус»: статус из эпизода или из итога, факты не меняются.
  const saved = collectWorkRecords(s).map((r) => {
    const copy = { ...r };
    delete copy.status;
    return copy;
  });
  const legacy = { ...saved.find((r) => r.id === 'SRV-101'), id: 'SRV-090' };
  // Записи типа «Доработка» из старых сохранений в «Работы» не переносятся (Р-130).
  const rework = { ...legacy, id: 'RET-502-1', mode: 'Доработка' };
  records = Object.fromEntries(
    collectWorkRecords(s, [...saved, legacy, rework]).map((r) => [r.id, r]),
  );
  assert.equal(records['RET-502-1'], undefined);
  assert.equal(records['SRV-101'].status, 'Завершена');
  assert.deepEqual(records['SRV-090'], { ...legacy, status: 'Выполнена' });
});
