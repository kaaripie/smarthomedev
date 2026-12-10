import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApi } from './api/demo.mjs';
import { initialRegistryState } from './demo/initial-state.mjs';
import { headIdentityState } from './api/work-session.mjs';

function setup(patch = {}) {
  const state = initialRegistryState();
  const row = state.rows.find((item) => item.id === 'a3');
  row.phase = 'heads';
  row.snapshot.positions = [{ code: 'H1', type: 'head-speaker', model: 'speaker' }];
  row.bound = { H1: 'head-201' };
  row.headBindings = {
    H1: { status: 'confirmed', deviceId: 'head-201', sn: 'SN-201', model: 'speaker' },
  };
  Object.assign(row, patch);
  const store = {
    value: JSON.stringify(state),
    fail: false,
    getItem() {
      return this.value;
    },
    setItem(key, value) {
      if (this.fail) throw new Error('Unavailable');
      this.value = value;
    },
  };
  const request = {
    role: 'tech',
    actorId: 'w1',
    rowId: 'a3',
    code: 'H1',
    expectedRevision: 0,
    expectedBinding: headIdentityState(state, row, 'w1', 'H1').token,
    confirmed: true,
  };
  return { api: createDemoApi(store), store, request };
}

test('identity confirmation records evidence but does not finish the stage', async () => {
  const { api, store, request } = setup();
  const before = JSON.parse(store.value).rows.find((row) => row.id === 'a3');
  await api.confirmHeadIdentity(request);
  const state = JSON.parse(store.value);
  const row = state.rows.find((item) => item.id === 'a3');
  assert.deepEqual(row.bound, before.bound);
  assert.deepEqual(row.headBindings, before.headBindings);
  assert.deepEqual(row.snapshot, before.snapshot);
  assert.equal(row.phase, 'heads');
  assert.equal(row.sealed, before.sealed);
  assert.equal(row.headIdentityChecks.H1.actorId, 'w1');
  assert.equal(row.headIdentityHistory.length, 1);
  assert.equal(headIdentityState(state, row, 'w1', 'H1').verified, true);
  const saved = store.value;
  const repeat = { ...request, expectedRevision: 1 };
  await assert.rejects(api.confirmHeadIdentity(repeat), { code: 'BLOCKED' });
  assert.equal(store.value, saved);
});

test('role, actor and manual confirmation cannot be bypassed', async () => {
  const { api, store, request } = setup();
  const before = store.value;
  await assert.rejects(api.confirmHeadIdentity({ ...request, role: 'admin' }), {
    code: 'FORBIDDEN',
  });
  await assert.rejects(api.confirmHeadIdentity({ ...request, actorId: 'w2' }), {
    code: 'BLOCKED',
  });
  await assert.rejects(api.confirmHeadIdentity({ ...request, confirmed: 'true' }), {
    code: 'VALIDATION',
  });
  assert.equal(store.value, before);
});

test('paused, pending, service and other stages block identity writes', async () => {
  for (const patch of [
    { paused: true },
    { checkInProgress: 'test-check' },
    { service: true },
    { phase: 'devices' },
    { headBindings: {} },
    { bound: {} },
  ]) {
    const { api, store, request } = setup(patch);
    const before = store.value;
    await assert.rejects(api.confirmHeadIdentity(request), { code: 'BLOCKED' });
    assert.equal(store.value, before);
  }
});

test('an unknown transfer result or mismatched model is not a confirmed binding', async () => {
  for (const patch of [{ status: 'unknown' }, { model: 'hub' }, { sn: '' }]) {
    const context = setup();
    const state = JSON.parse(context.store.value);
    const row = state.rows.find((item) => item.id === 'a3');
    Object.assign(row.headBindings.H1, patch);
    context.store.value = JSON.stringify(state);
    const before = context.store.value;
    await assert.rejects(context.api.confirmHeadIdentity(context.request), { code: 'BLOCKED' });
    assert.equal(context.store.value, before);
  }
});

test('revision, binding token, history and storage failures do not persist a check', async () => {
  const { api, store, request } = setup();
  const before = store.value;
  await assert.rejects(api.confirmHeadIdentity({ ...request, expectedRevision: 9 }), {
    code: 'CONFLICT',
  });
  await assert.rejects(api.confirmHeadIdentity({ ...request, expectedBinding: 'stale' }), {
    code: 'CONFLICT',
  });
  store.fail = true;
  await assert.rejects(api.confirmHeadIdentity(request), { code: 'STORAGE' });
  assert.equal(store.value, before);
  const corrupt = setup({ headIdentityHistory: {} });
  await assert.rejects(corrupt.api.confirmHeadIdentity(corrupt.request), { code: 'CORRUPT' });
});
