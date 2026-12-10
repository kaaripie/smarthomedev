import { unpackStoredKitState } from './api/kit-lifecycle.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initialRegistryState } from './demo/initial-state.mjs';
import { createDemoApi } from './api/demo.mjs';
import { activeApartment } from './api/work-session.mjs';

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
    expectedRevision: 0,
  };
  return { api: createDemoApi(store), store, request };
}

const apartment = (state) => state.rows.find((row) => row.id === 'a3');
function progress(row) {
  const result = structuredClone(row);
  delete result.paused;
  delete result.kitStatus;
  delete result.workSessionHistory;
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

test('resume enforces one active apartment including service', async () => {
  for (const other of [
    { worker: 'w1', paused: false },
    { worker: 'w1', checkInProgress: 'test-check' },
    // Сервис отгруженного комплекта в работе (эталон: started && !paused).
    { paused: false, workCase: { workerId: 'w1', status: 'В работе' } },
  ]) {
    const { api, store, request } = setup({ paused: true }, other);
    const before = store.value;
    await assert.rejects(api.changeWorkSession({ ...request, action: 'resume' }), {
      code: 'BLOCKED',
    });
    assert.equal(store.value, before);
  }
});

test('a paused service does not occupy the technician (prototype: started && !paused)', async () => {
  const { api, request } = setup(
    { paused: true },
    { paused: true, workCase: { workerId: 'w1', status: 'В работе' } },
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

test('pending version allows pause and resume without changing the assigned snapshot', async () => {
  const { api, store, request } = setup();
  const state = unpackStoredKitState(JSON.parse(store.value));
  const current = state.templates.find((item) => item.id === 't1');
  state.templates.push({ ...current, id: 't1-v3', version: 3 });
  store.value = JSON.stringify(state);
  await api.changeWorkSession(request);
  const command = { ...request, action: 'resume', expectedRevision: 1 };
  await api.changeWorkSession(command);
  const row = unpackStoredKitState(JSON.parse(store.value)).rows.find(
    (r) => r.id === request.rowId,
  );
  assert.equal(row.paused, false);
  assert.equal(row.version, current.version);
});
