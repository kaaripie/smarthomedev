import { unpackStoredKitState } from './api/kit-lifecycle.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialRegistryState } from './demo/initial-state.ts';
import { createDemoApi } from './api/demo.ts';
import { activeApartment } from './api/work-session.ts';
import { longPauseDeadline } from './api/production-calendar.ts';

function setup(patch = {}, otherPatch = {}) {
  const state = initialRegistryState();
  Object.assign(
    state.rows.find((row) => row.id === 'a3'),
    {
      phase: 'heads',
      bound: { H1: { deviceId: 'demo-1', sn: 'serial-1' } },
      checks: { H1: true },
      ...patch,
    },
  );
  Object.assign(
    state.rows.find((row) => row.id === 'a4'),
    otherPatch,
  );
  const store = {
    value: JSON.stringify(state),
    writes: 0,
    fail: false,
    getItem() {
      return this.value;
    },
    setItem(key, value) {
      if (this.fail) throw new Error('Unavailable');
      this.value = value;
      this.writes++;
    },
  };
  const request = {
    role: 'tech',
    actorId: 'w1',
    rowId: 'a3',
    action: 'pause',
    pauseReason: 'Нет оборудования',
    expectedRevision: 0,
  };
  return { api: createDemoApi(store), store, request };
}

const apartment = (state) => state.rows.find((row) => row.id === 'a3');
test('К4: пустая причина и причина вне справочника (Р-52) отклонены без записи; календарная граница ставит К4д один раз', async (t) => {
  const start = Date.parse('2026-12-29T22:17:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const { api, store, request } = setup();
  const before = store.value;
  for (const pauseReason of [null, ' \t ', 7, 'Ожидаем электрика', ' Неисправность ']) {
    await assert.rejects(api.changeWorkSession({ ...request, pauseReason }), {
      code: 'VALIDATION',
    });
    assert.equal(store.value, before);
  }
  await api.changeWorkSession({ ...request, pauseReason: 'Неисправность' });
  const paused = apartment(unpackStoredKitState(JSON.parse(store.value)));
  assert.equal(paused.workSessionHistory.at(-1).reason, 'Неисправность');
  const due = Date.parse('2027-01-14T22:17:00Z');
  assert.equal(Date.parse(longPauseDeadline(paused)), due);
  t.mock.timers.setTime(due - 1);
  assert.equal(apartment(await api.getRegistry()).kitStatus, 'K4');
  t.mock.timers.setTime(due);
  const registry = await api.getRegistry();
  assert.equal(apartment(registry).kitKey, 'longPause');
  assert.equal(apartment(registry).kitLabel, 'Приостановлен – долго');
  assert.equal(apartment(JSON.parse(store.value)).kitStatus, 'K4d');
  const saved = store.value;
  await api.getRegistry();
  assert.equal(store.value, saved);
  await api.changeWorkSession({
    ...request,
    action: 'resume',
    expectedRevision: registry.revision,
  });
  assert.equal(apartment(JSON.parse(store.value)).kitStatus, 'K3');
  assert.equal(
    longPauseDeadline({ pauseStartedAt: '2027-02-15T10:00:00Z' }),
    '2027-02-20T10:00:00.000Z',
  );
});
function progress(row) {
  const result = structuredClone(row);
  delete result.paused;
  delete result.kitStatus;
  delete result.workSessionHistory;
  delete result.pauseStartedAt;
  return result;
}

test('pause and resume preserve progress and legacy preparation', async () => {
  const { api, store, request } = setup();
  const before = unpackStoredKitState(JSON.parse(store.value));
  await api.changeWorkSession(request);
  const paused = unpackStoredKitState(JSON.parse(store.value));
  assert.equal(apartment(paused).kitStatus, 'K4');
  assert.equal(apartment(paused).paused, true);
  assert.equal(activeApartment(paused, 'w1'), undefined);
  assert.deepEqual(progress(apartment(paused)), progress(apartment(before)));
  await api.changeWorkSession({ ...request, action: 'resume', expectedRevision: 1 });
  const after = unpackStoredKitState(JSON.parse(store.value));
  assert.equal(apartment(after).kitStatus, 'K3');
  assert.equal(apartment(after).paused, false);
  assert.equal(activeApartment(after, 'w1').id, 'a3');
  assert.equal(apartment(after).assemblyStart, undefined);
  assert.deepEqual(progress(apartment(after)), progress(apartment(before)));
  assert.equal(after.revision, 2);
  const history = apartment(after).workSessionHistory;
  assert.deepEqual(
    history.map((item) => item.action),
    ['pause', 'resume'],
  );
  for (const entry of history) {
    assert.equal(entry.actorId, 'w1');
    assert.equal(Number.isNaN(Date.parse(entry.at)), false);
  }
  assert.deepEqual(
    after.rows.filter((row) => row.id !== 'a3'),
    before.rows.filter((row) => row.id !== 'a3'),
  );
});

test('only the assigned technician may pause or resume', async () => {
  const { api, store, request } = setup();
  const before = store.value;
  for (const role of ['admin', 'rp', 'engineer', 'unknown']) {
    await assert.rejects(api.changeWorkSession({ ...request, role }), { code: 'FORBIDDEN' });
  }
  for (const actorId of ['w2', 'unknown']) {
    await assert.rejects(api.changeWorkSession({ ...request, actorId }), { code: 'BLOCKED' });
  }
  assert.equal(store.value, before);
});

test('invalid stages and contexts block ordinary pause', async () => {
  for (const patch of [
    { started: false },
    { paused: true },
    { paused: 'false' },
    { sealed: true },
    { shipped: true },
    { resident: true },
    { service: true },
    { rework: true },
    { workCase: {} },
  ]) {
    const { api, store, request } = setup(patch);
    const before = store.value;
    await assert.rejects(api.changeWorkSession(request), { code: 'BLOCKED' });
    assert.equal(store.value, before);
  }
});

test('pending operations block pause and resume', async () => {
  for (const action of ['pause', 'resume']) {
    const { api, store, request } = setup({
      checkInProgress: 'test-check',
      paused: action === 'resume',
    });
    const before = store.value;
    await assert.rejects(api.changeWorkSession({ ...request, action }), { code: 'BLOCKED' });
    assert.equal(store.value, before);
    assert.equal(store.writes, 0);
  }
});

test('a legacy pending flag does not require a supervisor to allow pause or resume', async () => {
  for (const action of ['pause', 'resume']) {
    const { api, request } = setup({ pending: true, paused: action === 'resume' });
    await api.changeWorkSession({ ...request, action });
  }
});

test('resume enforces one active assembly or rework', async () => {
  for (const other of [
    { worker: 'w1', paused: false },
    { worker: 'w1', checkInProgress: 'test-check' },
    { paused: false, workCase: { kind: 'rework', workerId: 'w1', status: 'В работе' } },
  ]) {
    const { api, store, request } = setup({ paused: true }, other);
    const before = store.value;
    await assert.rejects(api.changeWorkSession({ ...request, action: 'resume' }), {
      code: 'BLOCKED',
    });
    assert.equal(store.value, before);
  }
});

test('a running service does not occupy the technician', async () => {
  const { api, request } = setup(
    { paused: true },
    {
      paused: false,
      shipped: true,
      workCase: { kind: 'service', workerId: 'w1', status: 'В работе' },
    },
  );
  const result = await api.changeWorkSession({ ...request, action: 'resume' });
  assert.ok(result);
});

test('stale revision and repeat pause do not duplicate history', async () => {
  const { api, store, request } = setup();
  const before = store.value;
  await assert.rejects(api.changeWorkSession({ ...request, expectedRevision: 9 }), {
    code: 'CONFLICT',
  });
  assert.equal(store.value, before);
  const results = await Promise.allSettled([
    api.changeWorkSession(request),
    api.changeWorkSession(request),
  ]);
  assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1);
  assert.equal(store.writes, 1);
  await assert.rejects(api.changeWorkSession({ ...request, expectedRevision: 1 }), {
    code: 'BLOCKED',
  });
  assert.equal(
    apartment(unpackStoredKitState(JSON.parse(store.value))).workSessionHistory.length,
    1,
  );
});

test('corrupt history and exhausted revisions are preserved', async () => {
  const { api, store, request } = setup({ workSessionHistory: {} });
  const before = store.value;
  await assert.rejects(api.changeWorkSession(request), { code: 'CORRUPT' });
  assert.equal(store.value, before);
  const valid = setup();
  const state = unpackStoredKitState(JSON.parse(valid.store.value));
  state.revision = Number.MAX_SAFE_INTEGER;
  valid.store.value = JSON.stringify(state);
  const saved = valid.store.value;
  const command = { ...valid.request, expectedRevision: Number.MAX_SAFE_INTEGER };
  await assert.rejects(valid.api.changeWorkSession(command), { code: 'VALIDATION' });
  assert.equal(valid.store.value, saved);
});

test('storage failure does not persist a pause', async () => {
  const { api, store, request } = setup();
  const before = store.value;
  store.fail = true;
  await assert.rejects(api.changeWorkSession(request), { code: 'STORAGE' });
  assert.equal(store.value, before);
});

test('pending version allows pause, but resume waits for the engineer and keeps the snapshot', async () => {
  const { api, store, request } = setup();
  const state = unpackStoredKitState(JSON.parse(store.value));
  const current = state.templates.find((item) => item.id === 't1');
  state.templates.push({ ...current, id: 't1-v3', version: 3 });
  store.value = JSON.stringify(state);
  await api.changeWorkSession(request);
  const command = { ...request, action: 'resume', expectedRevision: 1 };
  // Пауза — безопасная точка: продолжение по старому снимку ждёт решения инженера по v3.
  await assert.rejects(api.changeWorkSession(command), {
    code: 'BLOCKED',
    message: 'Ждём решения инженера по версии шаблона v3',
  });
  const paused = unpackStoredKitState(JSON.parse(store.value));
  const row = paused.rows.find((r) => r.id === request.rowId);
  assert.equal(row.paused, true);
  row.versionDecisions = [
    {
      family: current.family,
      version: 3,
      choice: 'keep',
      reason: 'Изменения v3 не касаются квартиры',
    },
  ];
  store.value = JSON.stringify(paused);
  await api.changeWorkSession(command);
  const resumed = unpackStoredKitState(JSON.parse(store.value)).rows.find(
    (r) => r.id === request.rowId,
  );
  assert.equal(resumed.paused, false);
  assert.equal(resumed.version, current.version);
});
