import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeadMarkingMethods, headMarkingState } from './api/head-marking.mjs';
import { headIdentityState } from './api/work-session.mjs';

function setup() {
  const template = {
    id: 'template',
    obj: 'o1',
    family: 'family',
    version: 1,
    published: true,
    positions: [{ code: 'H1', type: 'head-hub', model: 'hub' }],
  };
  const row = {
    id: 'a',
    obj: 'o1',
    tpl: template.id,
    version: 1,
    snapshot: template,
    worker: 'w1',
    started: true,
    phase: 'heads',
    paused: false,
    bound: { H1: 'device' },
    headBindings: { H1: { status: 'confirmed', deviceId: 'device', sn: 'serial', model: 'hub' } },
  };
  const state = { revision: 0, templates: [template], rows: [row] };
  row.headIdentityChecks = { H1: { token: headIdentityState(state, row, 'w1', 'H1').token } };
  let value = JSON.stringify(state);
  let writes = 0;
  let fail = false;
  class ApiError extends Error {
    constructor(code, message) {
      super(message);
      this.code = code;
    }
  }
  const api = createHeadMarkingMethods({
    read: () => JSON.parse(value),
    save(next) {
      if (fail) throw new ApiError('STORAGE', 'Unavailable');
      value = JSON.stringify(next);
      writes++;
    },
    ApiError,
  });
  const request = {
    role: 'tech',
    actorId: 'w1',
    rowId: 'a',
    code: 'H1',
    expectedRevision: 0,
    expectedBinding: row.headIdentityChecks.H1.token,
    printed: true,
    deviceLabel: true,
    slotLabel: true,
  };
  return {
    api,
    request,
    get value() {
      return value;
    },
    get writes() {
      return writes;
    },
    mutate(fn) {
      const next = JSON.parse(value);
      fn(next, next.rows[0]);
      value = JSON.stringify(next);
    },
    fail() {
      fail = true;
    },
  };
}

test('marking records the instance and actor without advancing or changing bindings', async () => {
  const s = setup();
  const before = JSON.parse(s.value);
  await s.api.confirmHeadMarking(s.request);
  const after = JSON.parse(s.value);
  assert.equal(after.revision, 1);
  assert.equal(after.rows[0].phase, 'heads');
  assert.deepEqual(after.rows[0].bound, before.rows[0].bound);
  assert.deepEqual(after.rows[0].headBindings, before.rows[0].headBindings);
  assert.deepEqual(after.rows[0].snapshot, before.rows[0].snapshot);
  const result = after.rows[0].headMarkings.H1;
  assert.equal(result.actorId, 'w1');
  assert.equal(result.deviceId, 'device');
  assert.equal(result.sn, 'serial');
  assert.equal(result.printed, true);
  assert.equal(result.deviceLabel, true);
  assert.equal(result.slotLabel, true);
  assert.equal(Number.isNaN(Date.parse(result.at)), false);
  assert.deepEqual(after.rows[0].headMarkingHistory, [result]);
});

test('both physical labels require explicit confirmation', async () => {
  for (const patch of [
    { printed: undefined },
    { printed: false },
    { printed: 'true' },
    { deviceLabel: false },
    { slotLabel: false },
    { slotLabel: 'true' },
  ]) {
    const s = setup();
    const before = s.value;
    await assert.rejects(s.api.confirmHeadMarking({ ...s.request, ...patch }), {
      code: 'VALIDATION',
    });
    assert.equal(s.value, before);
    assert.equal(s.writes, 0);
  }
});

test('roles, actors, unsafe state and separate contexts cannot mark a head', async () => {
  for (const patch of [
    { role: 'engineer' },
    { role: 'admin' },
    { actorId: 'w2' },
    { actorId: 'unknown' },
  ]) {
    const s = setup();
    const before = s.value;
    await assert.rejects(s.api.confirmHeadMarking({ ...s.request, ...patch }));
    assert.equal(s.value, before);
  }
  for (const patch of [
    { paused: true },
    { checkInProgress: 'test-check' },
    { started: false },
    { phase: 'devices' },
    { problem: 'error' },
    { sealed: true },
    { shipped: true },
    { resident: true },
    { service: true },
    { rework: true },
    { workCase: {} },
    { changeWork: {} },
    { headIdentityChecks: {} },
  ]) {
    const s = setup();
    s.mutate((state, row) => Object.assign(row, patch));
    const before = s.value;
    await assert.rejects(s.api.confirmHeadMarking(s.request), { code: 'BLOCKED' });
    assert.equal(s.value, before);
    assert.equal(s.writes, 0);
  }
});

test('stale revision and binding token cannot save marking', async () => {
  for (const patch of [{ expectedRevision: 1 }, { expectedBinding: 'old' }]) {
    const s = setup();
    const before = s.value;
    await assert.rejects(s.api.confirmHeadMarking({ ...s.request, ...patch }), {
      code: 'CONFLICT',
    });
    assert.equal(s.value, before);
  }
});

test('duplicate calls do not duplicate marking history', async () => {
  const s = setup();
  const results = await Promise.allSettled([
    s.api.confirmHeadMarking(s.request),
    s.api.confirmHeadMarking(s.request),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  await assert.rejects(s.api.confirmHeadMarking({ ...s.request, expectedRevision: 1 }), {
    code: 'BLOCKED',
  });
  assert.equal(s.writes, 1);
});

test('changing the bound instance invalidates the displayed marking', async () => {
  const s = setup();
  await s.api.confirmHeadMarking(s.request);
  s.mutate((state, row) => {
    row.bound.H1 = 'replacement';
    row.headBindings.H1.deviceId = 'replacement';
  });
  const state = JSON.parse(s.value);
  const view = headMarkingState(state, state.rows[0], 'w1', 'H1');
  assert.equal(view.marked, false);
  assert.equal(view.verified, false);
  await assert.rejects(s.api.confirmHeadMarking({ ...s.request, expectedRevision: 1 }));
});

test('corrupt history, overflow and storage failure preserve persisted state', async () => {
  for (const patch of [{ headMarkings: [] }, { headMarkingHistory: {} }]) {
    const s = setup();
    s.mutate((state, row) => Object.assign(row, patch));
    const before = s.value;
    await assert.rejects(s.api.confirmHeadMarking(s.request), { code: 'CORRUPT' });
    assert.equal(s.value, before);
  }
  const s = setup();
  s.mutate((state) => {
    state.revision = Number.MAX_SAFE_INTEGER;
  });
  const before = s.value;
  await assert.rejects(
    s.api.confirmHeadMarking({ ...s.request, expectedRevision: Number.MAX_SAFE_INTEGER }),
    { code: 'VALIDATION' },
  );
  assert.equal(s.value, before);
  const failing = setup();
  failing.fail();
  const saved = failing.value;
  await assert.rejects(failing.api.confirmHeadMarking(failing.request), { code: 'STORAGE' });
  assert.equal(failing.value, saved);
});
