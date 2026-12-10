import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeadStageMethods, headStageState } from './head-stage.mjs';
import { createHeadStageApi, headStageDemoState } from '../demo/head-stage-api.mjs';
import { createHeadMarkingMethods } from './head-marking.mjs';
import { createWorkSessionMethods, headIdentityState } from './work-session.mjs';

class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
async function fixture({ verified = true, marked = true, multiple = false } = {}) {
  let state = headStageDemoState(0);
  let writes = 0;
  let failSave = false;
  const row = () => state.rows.find((item) => item.id === 'a3');
  if (multiple) {
    row().snapshot.positions.push({ code: 'H2', type: 'head-hub', model: 'hub' });
    row().snapshot.headCheckPlan.checks.push({
      id: 'H2-response',
      code: 'H2',
      title: 'Хаб',
      instruction: 'Проверить',
      expected: 'Реакция',
    });
  }
  const context = {
    read: () => structuredClone(state),
    save: (value) => {
      if (failSave) throw new ApiError('STORAGE', 'Нет записи');
      state = structuredClone(value);
      writes++;
    },
    ApiError,
  };
  const api = {
    ...createHeadStageMethods(context),
    ...createHeadMarkingMethods(context),
    ...createWorkSessionMethods(context),
  };
  const common = () => ({
    role: 'tech',
    actorId: 'w1',
    rowId: 'a3',
    expectedRevision: state.revision,
  });
  async function identity(code = 'H1') {
    await api.confirmHeadIdentity({
      ...common(),
      code,
      confirmed: true,
      expectedBinding: headIdentityState(state, row(), 'w1', code).token,
    });
  }
  async function mark(code = 'H1') {
    await api.confirmHeadMarking({
      ...common(),
      code,
      printed: true,
      deviceLabel: true,
      slotLabel: true,
      expectedBinding: headIdentityState(state, row(), 'w1', code).token,
    });
  }
  const request = (patch = {}) => ({
    ...common(),
    checkId: 'H1-response',
    passed: true,
    observed: 'Звук слышен',
    contextToken: headStageState(state, row(), 'w1').checks.find((c) => c.id === 'H1-response')
      ?.token,
    ...patch,
  });
  if (verified) await identity();
  if (marked) await mark();
  writes = 0;
  return {
    api,
    row,
    state: () => state,
    writes: () => writes,
    identity,
    mark,
    request,
    mutate: (fn) => fn(state, row()),
    fail: () => {
      failSave = true;
    },
  };
}

test('inspection does not write or make a position ready without proof', async () => {
  const h = await fixture();
  const before = structuredClone(h.state());
  assert.equal(headStageState(h.state(), h.row(), 'w1').ready, false);
  assert.deepEqual(h.state(), before);
  assert.equal(h.writes(), 0);
});
test('last check writes proof and the stage event once, in one save', async () => {
  const h = await fixture();
  const old = h.request();
  assert.equal((await h.api.recordHeadCheck(old)).advanced, true);
  assert.equal(h.writes(), 1);
  assert.equal(h.row().phase, 'devices');
  assert.equal(h.row().headStageHistory.length, 1);
  assert.equal(h.row().headCheckHistory[0].actorId, 'w1');
  assert.equal(h.row().sealed, undefined);
  await assert.rejects(h.api.recordHeadCheck(old), { code: 'CONFLICT' });
  assert.equal(h.writes(), 1);
});
test('last physical marking also closes the stage atomically', async () => {
  const h = await fixture({ marked: false });
  assert.equal((await h.api.recordHeadCheck(h.request())).advanced, false);
  await h.mark();
  assert.equal(h.row().phase, 'devices');
  assert.equal(h.writes(), 2);
  assert.equal(h.row().headStageHistory.length, 1);
});
test('negative result blocks completion and retry preserves history', async () => {
  const h = await fixture();
  await h.api.recordHeadCheck(h.request({ passed: false, observed: 'Нет звука' }));
  assert.equal(h.row().phase, 'heads');
  await h.api.recordHeadCheck(h.request());
  assert.equal(h.row().headCheckHistory.length, 2);
  assert.equal(h.row().headCheckHistory[0].passed, false);
  assert.equal(h.row().phase, 'devices');
});
test('each Hn can be checked independently and all are required for completion', async () => {
  const h = await fixture({ multiple: true });
  await h.api.recordHeadCheck(h.request());
  assert.equal(h.row().phase, 'heads');
  h.mutate((state, row) => {
    row.bound.H2 = 'demo-hub';
    row.headBindings.H2 = { status: 'confirmed', deviceId: 'demo-hub', sn: 'HUB-SN', model: 'hub' };
  });
  await h.identity('H2');
  await h.mark('H2');
  const view = headStageState(h.state(), h.row(), 'w1');
  assert.equal(view.checks.find((c) => c.code === 'H1').passed, true);
  await h.api.recordHeadCheck(
    h.request({
      checkId: 'H2-response',
      contextToken: view.checks.find((c) => c.code === 'H2').token,
      observed: 'Хаб реагирует',
    }),
  );
  assert.equal(h.row().phase, 'devices');
});
for (const patch of [
  { role: 'admin' },
  { actorId: 'w2' },
  { actorId: 'unknown' },
  { rowId: 'missing' },
  { expectedRevision: -1 },
  { contextToken: 'stale' },
  { checkId: 'missing' },
  { passed: 'yes' },
  { observed: '' },
  { observed: 'x'.repeat(1001) },
]) {
  test(`invalid request does not write: ${Object.keys(patch)[0]}=${String(Object.values(patch)[0]).slice(0, 20)}`, async () => {
    const h = await fixture();
    const before = structuredClone(h.state());
    await assert.rejects(h.api.recordHeadCheck(h.request(patch)));
    assert.deepEqual(h.state(), before);
    assert.equal(h.writes(), 0);
  });
}
const blockedCases = {
  pause: (s, r) => {
    r.paused = true;
  },
  'running check': (s, r) => {
    r.checkInProgress = 'test-check';
  },
  problem: (s, r) => {
    r.problem = 'Ошибка';
  },
  resident: (s, r) => {
    r.resident = true;
  },
  shipped: (s, r) => {
    r.shipped = true;
  },
  sealed: (s, r) => {
    r.sealed = true;
  },
  service: (s, r) => {
    r.service = true;
  },
  workCase: (s, r) => {
    r.workCase = {};
  },
  rework: (s, r) => {
    r.rework = true;
  },
  wrongPhase: (s, r) => {
    r.phase = 'tests';
  },
  otherApartment: (s) => {
    s.rows.find((r) => r.id === 'a2').started = true;
  },
  duplicateDevice: (s, r) => {
    s.rows[0].bound = { H9: r.bound.H1 };
  },
  mismatchModel: (s, r) => {
    r.headBindings.H1.model = 'wrong';
  },
  extraBinding: (s, r) => {
    r.bound.unknown = 'other';
  },
  extraHead: (s, r) => {
    r.headBindings.H7 = {};
  },
  duplicatePosition: (s, r) => {
    r.snapshot.positions.push(r.snapshot.positions[0]);
  },
  wrongQuantity: (s, r) => {
    r.snapshot.positions[0].quantity = 2;
  },
  missingPlan: (s, r) => {
    delete r.snapshot.headCheckPlan;
  },
  emptyPlan: (s, r) => {
    r.snapshot.headCheckPlan.checks = [];
  },
  unknownPlan: (s, r) => {
    r.snapshot.headCheckPlan.scope = 'production-unknown';
  },
  duplicateCheck: (s, r) => {
    r.snapshot.headCheckPlan.checks.push(r.snapshot.headCheckPlan.checks[0]);
  },
  corruptResults: (s, r) => {
    r.headCheckResults = [];
  },
  corruptHistory: (s, r) => {
    r.headCheckHistory = {};
  },
  corruptStageHistory: (s, r) => {
    r.headStageHistory = {};
  },
  overflow: (s) => {
    s.revision = Number.MAX_SAFE_INTEGER;
  },
};
for (const [name, mutate] of Object.entries(blockedCases)) {
  test(`real production guards reject ${name} without saving`, async () => {
    const h = await fixture();
    h.mutate(mutate);
    const before = structuredClone(h.state());
    await assert.rejects(h.api.recordHeadCheck(h.request()));
    assert.deepEqual(h.state(), before);
    assert.equal(h.writes(), 0);
  });
}
test('a newly published version leaves the head check on the current snapshot writable', async () => {
  const h = await fixture();
  h.mutate((s, r) => s.templates.push({ ...r.snapshot, id: 't1v3', version: 3 }));
  await h.api.recordHeadCheck(h.request());
  assert.equal(h.writes(), 1);
});
test('unverified head cannot be checked', async () => {
  const h = await fixture({ marked: false, verified: false });
  await assert.rejects(h.api.recordHeadCheck(h.request()));
  assert.equal(h.writes(), 0);
});
test('replacement makes old evidence stale and requires identity confirmation again', async () => {
  const h = await fixture({ marked: false });
  await h.api.recordHeadCheck(h.request());
  h.mutate((s, r) => {
    r.headBindings.H1.deviceId = 'replacement';
    r.bound.H1 = 'replacement';
  });
  assert.equal(headStageState(h.state(), h.row(), 'w1').checks[0].passed, false);
  await assert.rejects(h.api.recordHeadCheck(h.request()));
});
test('changed configuration invalidates an already prepared command', async () => {
  const h = await fixture();
  const request = h.request();
  h.mutate((s, r) => {
    r.snapshot.positions[1].name = 'Изменено';
  });
  await assert.rejects(h.api.recordHeadCheck(request), { code: 'CONFLICT' });
});
test('storage error never reports a successful check or mutates the input', async () => {
  const h = await fixture();
  const before = structuredClone(h.state());
  h.fail();
  await assert.rejects(h.api.recordHeadCheck(h.request()), { code: 'STORAGE' });
  assert.deepEqual(h.state(), before);
});
test('legacy marking without a plan is preserved and does not advance the stage', async () => {
  const h = await fixture({ marked: false });
  h.mutate((s, r) => {
    delete r.snapshot.headCheckPlan;
  });
  await h.mark();
  assert.equal(h.row().phase, 'heads');
  assert.equal(h.row().headMarkingHistory.length, 1);
});
test('demo loader uses the current revision and real state migration', async () => {
  let raw = JSON.stringify(headStageDemoState(8));
  const api = createHeadStageApi({
    getItem: () => raw,
    setItem: (key, value) => {
      raw = value;
    },
  });
  await assert.rejects(api.loadDemo(7), { code: 'CONFLICT' });
  await api.loadDemo(8);
  assert.equal(JSON.parse(raw).revision, 9);
  assert.equal(JSON.parse(raw).rows.length, 10);
});
