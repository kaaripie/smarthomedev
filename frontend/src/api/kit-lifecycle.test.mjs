import test from 'node:test';
import assert from 'node:assert/strict';
import { freshCabinetState } from '../demo/initial-state.ts';
import {
  kitStatuses,
  legacyKitRow,
  mayTransition,
  packKitState,
  projectKitFlags,
  statusAfterCommand,
  unpackStoredKitState,
} from './kit-lifecycle.ts';

test('every canonical status round-trips; storage contains no independent status switches', () => {
  for (const k of Object.keys(kitStatuses)) {
    const stored = { id: 'row', tpl: k === 'K1' ? null : 'tpl', worker: 'worker', kitStatus: k };
    assert.equal(statusAfterCommand(projectKitFlags(stored)), k);
    const original = { schema: 3, rows: [stored] };
    assert.deepEqual(packKitState(unpackStoredKitState(original), original), original);
  }
  const demo = packKitState(freshCabinetState());
  assert.equal(demo.schema, 3);
  for (const row of demo.rows) {
    assert.ok(Object.hasOwn(kitStatuses, row.kitStatus));
    for (const field of ['started', 'paused', 'sealed', 'shipped', 'service', 'resident'])
      assert.equal(Object.hasOwn(row, field), false);
    if (!['K1', 'K2'].includes(row.kitStatus)) assert.ok(row.worker);
  }
});

test('encoded status changes only along allowed edges; errors leave the input untouched', () => {
  const previous = {
    schema: 3,
    rows: [{ id: 'row', tpl: 'tpl', worker: 'worker', kitStatus: 'K2' }],
  };
  const view = unpackStoredKitState(previous);
  view.rows[0].started = true;
  assert.equal(packKitState(view, previous).rows[0].kitStatus, 'K3');
  view.rows[0].shipped = true;
  assert.throws(() => packKitState(view, previous), { code: 'INVALID_KIT_STATUS' });
  view.rows[0].kitStatus = 'K9';
  assert.throws(() => packKitState(view, previous), /Прямая запись/);
  assert.equal(previous.rows[0].kitStatus, 'K2');
  assert.throws(
    () => unpackStoredKitState({ schema: 3, rows: [{ kitStatus: 'K9', paused: true }] }),
    /старые признаки/,
  );
  assert.throws(
    () => unpackStoredKitState({ schema: 3, rows: [{ kitStatus: 'missing' }] }),
    /Неизвестный/,
  );
  // Р-129: статуса «Приостановлен – долго» нет; сохранённая раньше K4d читается как пауза K4.
  assert.ok(!Object.hasOwn(kitStatuses, 'K4d'));
  assert.ok(!mayTransition('K4', 'K4d'));
  assert.ok(mayTransition('K4', 'K3'));
  const legacy = unpackStoredKitState({
    schema: 3,
    rows: [{ kitStatus: 'K4d', worker: 'w2', pauseStartedAt: '2026-03-02T08:00:00Z' }],
  }).rows[0];
  assert.equal(legacy.kitStatus, 'K4');
  assert.equal(legacy.paused, true);
  assert.equal(Object.hasOwn(legacy, 'pauseStartedAt'), false);
  assert.ok(!mayTransition('K14', 'K9'));
  for (const worker of [null, false, ' '])
    assert.throws(
      () => unpackStoredKitState({ schema: 3, rows: [{ kitStatus: 'K4', worker }] }),
      /необходим наладчик/,
    );
});

test('наладчик обязателен для изменённой квартиры, а не для неизменённой соседней записи', () => {
  for (const schema of [2, 3]) {
    const previous = {
      schema,
      rows: [
        {
          id: 'old',
          number: '9',
          tpl: 't',
          ...(schema === 2 ? { started: true } : { kitStatus: 'K3' }),
        },
        {
          id: 'ok',
          number: '8',
          tpl: 't',
          worker: 'w2',
          ...(schema === 2 ? {} : { kitStatus: 'K2' }),
        },
      ],
    };
    const state = {
      ...previous,
      rows: previous.rows.map((r) => (schema === 3 ? projectKitFlags(r) : { ...r })),
    };
    state.rows[1].started = true;
    assert.equal(packKitState(state, previous).rows[1].kitStatus, 'K3');
    state.rows[0].number = '10';
    assert.throws(() => packKitState(state, previous), /необходим наладчик/);
  }
});

test('Р-130: К5 возвращается в К3 и упаковывается заново; статусов доработки нет', () => {
  for (const k of ['K6', 'K7', 'K8']) assert.ok(!Object.hasOwn(kitStatuses, k), k);
  assert.ok(mayTransition('K5', 'K3'));
  assert.ok(!mayTransition('K5', 'K4'));
  let state = { schema: 3, rows: [{ id: 'a', tpl: 't', worker: 'w', kitStatus: 'K5' }] };
  function write(update, target) {
    const view = unpackStoredKitState(state);
    update(view.rows[0]);
    state = packKitState(view, state);
    assert.equal(state.rows[0].kitStatus, target);
  }
  write((row) => Object.assign(row, { sealed: false, started: true, paused: false }), 'K3');
  write((row) => (row.paused = true), 'K4');
  write((row) => (row.paused = false), 'K3');
  write((row) => (row.sealed = true), 'K5');
});

test('Р-130: доработка из старых сохранений читается как К3 на «Упаковке» без сброса', () => {
  const packed = { done: { by: 'w', at: 'old' }, seal: 'S-1' };
  for (const stored of [
    { kitStatus: 'K6' },
    { kitStatus: 'K7' },
    { kitStatus: 'K8' },
  ]) {
    const row = unpackStoredKitState({
      schema: 3,
      rows: [{ id: 'a', tpl: 't', worker: 'w', packing: packed, finalChecks: { x: 1 }, ...stored }],
    }).rows[0];
    assert.equal(row.kitStatus, 'K3', stored.kitStatus);
    assert.equal(row.started, true);
    assert.notEqual(row.paused, true);
    assert.notEqual(row.sealed, true);
    assert.equal(row.phase, 'packing');
    assert.equal(row.packing, undefined);
    assert.deepEqual(row.finalChecks, { x: 1 }, 'итоговые проверки сохранены');
  }
  // Схема 2: признаки доработки и работа по версии внутри неё отбрасываются.
  const row = legacyKitRow({
    id: 'a',
    tpl: 't',
    worker: 'w',
    started: true,
    paused: true,
    sealed: false,
    rework: true,
    returnToWork: { status: 'Активен', workId: 'W1' },
    returnHistory: [{}],
    changeWork: { id: 'W1' },
    templateDecision: 'rework',
    targetTpl: 't2',
  });
  assert.equal(row.phase, 'packing');
  assert.equal(row.paused, false);
  for (const key of ['rework', 'returnToWork', 'returnHistory', 'changeWork', 'templateDecision', 'targetTpl'])
    assert.equal(Object.hasOwn(row, key), false, key);
  // Отгруженный комплект с закрытой историей доработки – только чистка ключей.
  const shipped = legacyKitRow({ id: 'b', kitStatus: 'K9', worker: 'w', returnHistory: [{}] });
  assert.deepEqual(shipped, { id: 'b', kitStatus: 'K9', worker: 'w' });
}); // prettier-ignore

test('Р-133: решения по версии и работы по изменению из старых сохранений отбрасываются без сброса', () => {
  const snapshot = { id: 't1', version: 1, layoutBehind: true, positions: [] };
  const row = {
    id: 'x',
    tpl: 't1',
    version: 1,
    snapshot,
    started: true,
    changeWork: { id: 'tw1', kind: 'update', status: 'Назначена' },
    versionDecisions: [{ version: 2, choice: 'keep', reason: 'Согласовано' }],
    templateDecision: 'keep',
    workCase: { id: 'wc-tw1', kind: 'change', workId: 'tw1', status: 'В работе' },
  };
  const read = legacyKitRow(row);
  for (const key of ['changeWork', 'versionDecisions', 'templateDecision', 'workCase'])
    assert.equal(Object.hasOwn(read, key), false, key);
  assert.equal('layoutBehind' in read.snapshot, false);
  assert.deepEqual(
    [read.tpl, read.version, read.snapshot.version, read.started],
    ['t1', 1, 1, true],
  );
  assert.equal(snapshot.layoutBehind, true, 'исходные данные не мутируются');
  // Сервисный контекст сохраняется.
  const service = { id: 'y', workCase: { kind: 'service', status: 'В работе' } };
  assert.equal(legacyKitRow(service), service);
});
