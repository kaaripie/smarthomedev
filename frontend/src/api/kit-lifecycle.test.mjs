import test from 'node:test';
import assert from 'node:assert/strict';
import { freshCabinetState } from '../demo/initial-state.ts';
import {
  kitStatuses,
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
    for (const field of ['started', 'paused', 'sealed', 'rework', 'shipped', 'service', 'resident'])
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

test('manual return keeps its own workflow across waiting, resuming, pausing and resealing', () => {
  let state = { schema: 3, rows: [{ id: 'a', tpl: 't', worker: 'w', kitStatus: 'K5' }] };
  function write(update, target) {
    const view = unpackStoredKitState(state);
    const row = view.rows[0];
    assert.notEqual(row.rework, true);
    update(row);
    state = packKitState(view, state);
    assert.equal(state.rows[0].kitStatus, target);
  }
  write(
    (row) =>
      Object.assign(row, {
        sealed: false,
        started: true,
        paused: true,
        returnToWork: { kind: 'manual', status: 'Активен' },
      }),
    'K6',
  );
  write((row) => {
    row.returnToWork.startedAt = 'now';
    row.paused = false;
  }, 'K7');
  write((row) => {
    row.paused = true;
  }, 'K8');
  write((row) => {
    row.paused = false;
  }, 'K7');
  write((row) => {
    row.sealed = true;
    row.returnToWork.status = 'Завершён';
  }, 'K5');
});
