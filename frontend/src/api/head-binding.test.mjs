import test from 'node:test';
import assert from 'node:assert/strict';
import { initialRegistryState } from '../demo/initial-state.mjs';
import { ensureUsersObjectState } from '../users_object/methods.mjs';
import { headIdentityState, createWorkSessionMethods } from './work-session.mjs';
import { headMarkingState } from './head-marking.mjs';
import {
  HEAD_BINDING_TEXT as T,
  createHeadBindingMethods,
  headBindingRoutes,
  headBindingView,
} from './head-binding.mjs';
import {
  assemblyManifest,
  createAssemblyStartMethods,
  preparationChecks,
} from './assembly-start.mjs';
import { createHeadMarkingMethods } from './head-marking.mjs';
import {
  DEMO_ACCOUNTS,
  createDemoHeadGateway,
  createHeadBindingDemoMethods,
} from '../demo/head-binding-demo.mjs';
import { headStageState } from './head-stage.mjs';
import { applicationRoutes } from './http-application.mjs';
import { createDemoApplicationApi } from '../demo/application-api.mjs';
import { registryForWorkspace } from '../cabinet-route.mjs';

class E extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// a4: «Двухкомнатная» v1 (H1 колонка, H2 хаб, H3 колонка 2), Наладчик 2, сборка начата.
function fixture(patch = {}) {
  const state = ensureUsersObjectState(initialRegistryState());
  const row = state.rows.find((item) => item.id === 'a4');
  Object.assign(row, { paused: false, assemblyStart: { manifest: 'm' } }, patch);
  let current = state;
  const read = () => structuredClone(current);
  const save = (next) => {
    current = structuredClone(next);
  };
  const gateway = createDemoHeadGateway();
  const api = createHeadBindingMethods({
    read,
    save,
    ApiError: E,
    gateway,
    accounts: DEMO_ACCOUNTS,
  });
  const demo = createHeadBindingDemoMethods({ read, save, ApiError: E });
  return { read, save, api, demo, gateway, get: () => current };
}
const req = (f, extra = {}) => ({
  role: 'tech',
  actorId: 'w2',
  rowId: 'a4',
  expectedRevision: f.get().revision,
  ...extra,
});
const rowOf = (f) => f.get().rows.find((r) => r.id === 'a4');

async function bindSpeaker(f, code = 'H1', sn = 'SN-REAL-1') {
  await f.api.confirmSpeakerApp(req(f, { code }));
  await f.api.confirmSpeakerSerial(req(f, { code, sn }));
  return f.demo.demoSpeakerPhrase(req(f, { code }));
}

test('speaker: three steps produce the confirmed binding read by identity check', async () => {
  const f = fixture();
  let view = headBindingView(f.get(), rowOf(f), 'w2', 'H1', { accounts: DEMO_ACCOUNTS });
  assert.equal(view.kind, 'speaker');
  assert.equal(view.reason, '');
  assert.deepEqual(view.speaker, {
    appConfirmed: false,
    serialConfirmed: null,
    serialDraft: null,
    waiting: false,
  });
  assert.equal(headIdentityState(f.get(), rowOf(f), 'w2', 'H1').binding, null);
  await assert.rejects(
    f.api.confirmSpeakerSerial(req(f, { code: 'H1', sn: 'X' })),
    /мобильному Салют/,
  );
  await f.api.confirmSpeakerApp(req(f, { code: 'H1' }));
  await assert.rejects(f.api.confirmSpeakerSerial(req(f, { code: 'H1', sn: '  ' })), (e) => {
    return e.code === 'VALIDATION' && e.message === T.serialRequired;
  });
  await assert.rejects(f.demo.demoSpeakerPhrase(req(f, { code: 'H1' })), /серийный номер/);
  await f.api.confirmSpeakerSerial(req(f, { code: 'H1', sn: ' SN-REAL-1 ' }));
  view = headBindingView(f.get(), rowOf(f), 'w2', 'H1', { accounts: DEMO_ACCOUNTS });
  assert.equal(view.speaker.serialConfirmed, 'SN-REAL-1');
  assert.equal(view.speaker.waiting, true);
  assert.equal(view.binding, null, 'no success before the platform confirms the phrase');
  const { deviceId } = await f.demo.demoSpeakerPhrase(req(f, { code: 'H1' }));
  const row = rowOf(f);
  assert.equal(row.bound.H1, deviceId);
  assert.equal(row.headBindings.H1.status, 'confirmed');
  assert.equal(row.headBindings.H1.sn, 'SN-REAL-1');
  assert.equal(row.headBindings.H1.model, 'speaker');
  assert.match(deviceId, /^DEV-202-H1-\d+$/);
  const identity = headIdentityState(f.get(), row, 'w2', 'H1');
  assert.equal(identity.reason, '');
  assert.equal(identity.binding.deviceId, deviceId);
  assert.deepEqual(
    row.headBindingHistory.map((item) => item.result),
    [T.logAppReady, T.logSerial, T.logSpeakerBound],
  );
  assert.deepEqual(
    f.gateway.calls.map(([name]) => name),
    ['awaitSpeaker'],
  );
});

test('speaker: «Не то устройство» on step 2 reopens the serial and stops waiting', async () => {
  const f = fixture();
  await f.api.confirmSpeakerApp(req(f, { code: 'H1' }));
  await f.api.confirmSpeakerSerial(req(f, { code: 'H1', sn: 'SN-A' }));
  await f.api.reopenSpeakerSerial(req(f, { code: 'H1' }));
  const view = headBindingView(f.get(), rowOf(f), 'w2', 'H1', { accounts: DEMO_ACCOUNTS });
  assert.equal(view.speaker.appConfirmed, true);
  assert.equal(view.speaker.serialConfirmed, null);
  assert.equal(view.speaker.serialDraft, 'SN-A');
  await assert.rejects(f.demo.demoSpeakerPhrase(req(f, { code: 'H1' })), /серийный номер/);
  assert.equal(f.gateway.calls.at(-1)[0], 'cancelSpeaker');
});

test('a bound position is never overwritten and a repeat creates no duplicate', async () => {
  const f = fixture();
  await bindSpeaker(f);
  const before = rowOf(f).bound.H1;
  for (const call of [
    () => f.api.confirmSpeakerApp(req(f, { code: 'H1' })),
    () => f.api.confirmSpeakerSerial(req(f, { code: 'H1', sn: 'B' })),
    () => f.demo.demoSpeakerPhrase(req(f, { code: 'H1' })),
  ]) {
    await assert.rejects(call(), (e) => e.code === 'BLOCKED');
  }
  assert.equal(rowOf(f).bound.H1, before);
  await bindSpeaker(f, 'H3', 'SN-REAL-3');
  const ids = Object.values(rowOf(f).bound);
  assert.equal(new Set(ids).size, ids.length);
});

test('hub: service home cards, «Использовать» transfers to B2B and removes the card', async () => {
  const f = fixture();
  let view = headBindingView(f.get(), rowOf(f), 'w2', 'H2', { accounts: DEMO_ACCOUNTS });
  assert.equal(view.kind, 'hub');
  assert.equal(view.hub.registered, true);
  assert.equal(view.hub.home.name, 'Сервисный дом · Наладчик 2 (стенд 2)');
  assert.deepEqual(
    view.hub.hubs.map((h) => [h.deviceId, h.sn, h.compatible]),
    [
      ['HUB-STAND-201', 'SN-STHUB-201', true],
      ['HUB-STAND-202', 'SN-STHUB-202', true],
      ['HUB-STAND-203', 'SN-STHUB-203', true],
    ],
  );
  await assert.rejects(
    f.api.useServiceHub(req(f, { code: 'H2', deviceId: 'HUB-OTHER' })),
    (e) => e.code === 'CONFLICT',
  );
  await assert.rejects(
    f.api.useServiceHub(req(f, { code: 'H1', deviceId: 'HUB-STAND-201' })),
    (e) => e.code === 'VALIDATION',
  );
  await f.api.useServiceHub(req(f, { code: 'H2', deviceId: 'HUB-STAND-202' }));
  const row = rowOf(f);
  assert.equal(row.bound.H2, 'HUB-STAND-202');
  assert.deepEqual(
    { ...row.headBindings.H2, at: undefined, by: undefined },
    {
      status: 'confirmed',
      deviceId: 'HUB-STAND-202',
      sn: 'SN-STHUB-202',
      model: 'hub',
      via: 'service-home',
      at: undefined,
      by: undefined,
    },
  );
  view = headBindingView(f.get(), row, 'w2', 'H2', { accounts: DEMO_ACCOUNTS });
  assert.equal(view.binding.deviceId, 'HUB-STAND-202');
  assert.deepEqual(
    view.hub.hubs.map((h) => h.deviceId),
    ['HUB-STAND-201', 'HUB-STAND-203'],
  );
  assert.equal(headIdentityState(f.get(), row, 'w2', 'H2').reason, '');
  await assert.rejects(
    f.api.useServiceHub(req(f, { code: 'H2', deviceId: 'HUB-STAND-201' })),
    (e) => e.code === 'BLOCKED',
  );
});

test('hub: no account or home blocks the path and offers demo registration', async () => {
  const g = fixture();
  const state = g.get();
  state.headServiceAccounts = { w2: { registered: false, email: '', home: null } };
  g.save(state);
  let view = headBindingView(g.get(), rowOf(g), 'w2', 'H2', { accounts: DEMO_ACCOUNTS });
  assert.equal(view.hub.registered, false);
  assert.equal(view.hub.home, null);
  await assert.rejects(
    g.api.useServiceHub(req(g, { code: 'H2', deviceId: 'HUB-STAND-201' })),
    (e) => e.message === T.needAccount,
  );
  await assert.rejects(g.demo.demoAddServiceHub(req(g, { code: 'H2' })), /сервисный дом/);
  await assert.rejects(g.demo.demoCreateServiceHome(req(g, { code: 'H2' })), /аккаунт/);
  await g.demo.demoRegisterServiceAccount(req(g, { code: 'H2' }));
  view = headBindingView(g.get(), rowOf(g), 'w2', 'H2', { accounts: DEMO_ACCOUNTS });
  assert.equal(view.hub.registered, true);
  assert.equal(view.hub.email, ['tech2', 'demo.invalid'].join('@'));
  assert.equal(view.hub.home, null);
  await g.demo.demoCreateServiceHome(req(g, { code: 'H2' }));
  view = headBindingView(g.get(), rowOf(g), 'w2', 'H2', { accounts: DEMO_ACCOUNTS });
  assert.equal(view.hub.home.name, 'Сервисный дом · 2');
  assert.deepEqual(view.hub.hubs, []);
  const { deviceId } = await g.demo.demoAddServiceHub(req(g, { code: 'H2' }));
  view = headBindingView(g.get(), rowOf(g), 'w2', 'H2', { accounts: DEMO_ACCOUNTS });
  assert.deepEqual(
    view.hub.hubs.map((h) => [h.deviceId, h.sn]),
    [[deviceId, `SN-${deviceId}`]],
  );
  await g.api.useServiceHub(req(g, { code: 'H2', deviceId }));
  assert.equal(rowOf(g).bound.H2, deviceId);
});

test('assigned technician, role, revision, pause, handover and other active flat are enforced', async () => {
  const f = fixture();
  await assert.rejects(
    f.api.confirmSpeakerApp(req(f, { code: 'H1', role: 'engineer' })),
    (e) => e.code === 'FORBIDDEN',
  );
  await assert.rejects(
    f.api.confirmSpeakerApp(req(f, { code: 'H1', actorId: 'w1' })),
    (e) => e.code === 'BLOCKED' && /назначенному наладчику/.test(e.message),
  );
  await assert.rejects(
    f.api.confirmSpeakerApp(req(f, { code: 'H1', expectedRevision: f.get().revision - 1 })),
    (e) => e.code === 'CONFLICT',
  );
  await assert.rejects(
    f.api.confirmSpeakerApp(req(f, { code: 'S1' })),
    (e) => e.code === 'VALIDATION',
  );
  for (const patch of [
    { paused: true },
    { sealed: true },
    { shipped: true },
    { problem: 'x' },
    { phase: 'devices' },
    { started: false },
  ]) {
    const g = fixture(patch);
    await assert.rejects(
      g.api.confirmSpeakerApp(req(g, { code: 'H1' })),
      (e) => e.code === 'BLOCKED',
      JSON.stringify(patch),
    );
    assert.notEqual(
      headBindingView(g.get(), rowOf(g), 'w2', 'H1', { accounts: DEMO_ACCOUNTS }).reason,
      '',
    );
  }
  const g = fixture();
  const state = g.get();
  Object.assign(
    state.rows.find((r) => r.id === 'a2'),
    { worker: 'w2', started: true, paused: false },
  );
  g.save(state);
  await assert.rejects(g.api.confirmSpeakerApp(req(g, { code: 'H1' })), /другая активная квартира/);
});

test('«Не то устройство» after binding resets checks and marking, keeps history, returns hub', async () => {
  const f = fixture();
  await f.api.useServiceHub(req(f, { code: 'H2', deviceId: 'HUB-STAND-201' }));
  const state = f.get();
  const row = state.rows.find((r) => r.id === 'a4');
  const token = headIdentityState(state, row, 'w2', 'H2').token;
  row.headIdentityChecks = { H2: { token } };
  row.headMarkings = { H2: { token } };
  row.headCheckResults = { 'H2-x': { code: 'H2' }, 'H1-x': { code: 'H1' } };
  row.finalChecks = { a: true };
  f.save(state);
  assert.equal(headMarkingState(f.get(), rowOf(f), 'w2', 'H2').marked, true);
  await f.api.returnHeadDevice(req(f, { code: 'H2' }));
  const after = rowOf(f);
  assert.equal(after.bound.H2, undefined);
  assert.equal(after.headBindings.H2, undefined);
  assert.equal(after.headIdentityChecks.H2, undefined);
  assert.equal(after.headMarkings.H2, undefined);
  assert.deepEqual(Object.keys(after.headCheckResults), ['H1-x']);
  assert.equal(after.finalChecks, undefined);
  assert.deepEqual(
    after.headBindingHistory.slice(-2).map((i) => i.result),
    [T.logReset, T.logHubReturned],
  );
  const view = headBindingView(f.get(), after, 'w2', 'H2', { accounts: DEMO_ACCOUNTS });
  assert.ok(view.hub.hubs.some((h) => h.deviceId === 'HUB-STAND-201'));
  assert.equal(f.gateway.calls.at(-1)[0], 'returnHub');
  await assert.rejects(f.api.returnHeadDevice(req(f, { code: 'H2' })), /не привязано/);
});

test('поломка головы: списывается только она, освобождаются зависимые, другие головы сохраняются', async () => {
  for (const code of ['H1', 'H2']) {
    const f = fixture();
    await bindSpeaker(f);
    await f.api.useServiceHub(req(f, { code: 'H2', deviceId: 'HUB-STAND-201' }));
    const state = f.get(),
      row = rowOf(f),
      binding = row.headBindings[code],
      other = code === 'H1' ? 'H2' : 'H1';
    const pos = (row.snapshot || state.templates.find((t) => t.id === row.tpl)).positions.find(
      (p) => p.parent === code,
    );
    if (pos) {
      row.bound[pos.code] = 'child-instance';
      row.deviceBindings = { ...row.deviceBindings, [pos.code]: { deviceId: 'child-instance' } };
    }
    const otherId = row.bound[other];
    row.phase = 'tests';
    f.save(state);
    const viewBefore = headBindingView(f.get(), rowOf(f), 'w2', code, { accounts: DEMO_ACCOUNTS });
    assert.ok(viewBefore.returnReason);
    assert.equal(viewBefore.brokenReason, '');
    if (pos) assert.ok(viewBefore.dependents.includes(pos.code));
    await f.api.returnHeadDevice(req(f, { code, disposition: 'broken' }));
    const next = rowOf(f);
    assert.equal(next.phase, 'heads');
    assert.equal(next.bound[other], otherId);
    assert.equal(next.headBindings[code], undefined);
    if (pos) {
      assert.equal(next.bound[pos.code], undefined);
      assert.equal(next.deviceBindings[pos.code], undefined);
    }
    assert.deepEqual(
      f.get().retiredDevices.map((d) => [d.deviceId, d.status]),
      [[binding.deviceId, 'Неисправен']],
    );
    assert.equal(f.gateway.calls.at(-1)[0], 'retireHead');
    if (code === 'H1') {
      await f.api.confirmSpeakerApp(req(f, { code }));
      await assert.rejects(f.api.confirmSpeakerSerial(req(f, { code, sn: binding.sn })), /списан/);
    } else {
      const view = headBindingView(f.get(), next, 'w2', code, { accounts: DEMO_ACCOUNTS });
      assert.ok(!view.hub.hubs.some((h) => h.deviceId === binding.deviceId));
      await assert.rejects(
        f.api.useServiceHub(req(f, { code, deviceId: binding.deviceId })),
        /недоступен/,
      );
    }
  }
});

test('speaker return goes to B2C and the flow starts again from step 1', async () => {
  const f = fixture();
  await bindSpeaker(f);
  await f.api.returnHeadDevice(req(f, { code: 'H1' }));
  const view = headBindingView(f.get(), rowOf(f), 'w2', 'H1', { accounts: DEMO_ACCOUNTS });
  assert.equal(view.binding, null);
  assert.deepEqual(view.speaker, {
    appConfirmed: false,
    serialConfirmed: null,
    serialDraft: null,
    waiting: false,
  });
  assert.equal(f.gateway.calls.at(-1)[0], 'returnSpeaker');
});

test('platform rejection or unknown outcome never shows success', async () => {
  for (const [outcome, code] of [
    ['rejected', 'BLOCKED'],
    ['timeout', 'OUTCOME_UNKNOWN'],
    ['throw', 'OUTCOME_UNKNOWN'],
  ]) {
    const f = fixture();
    const api = createHeadBindingMethods({
      read: f.read,
      save: f.save,
      ApiError: E,
      accounts: DEMO_ACCOUNTS,
      gateway: createDemoHeadGateway({
        transferHub: outcome,
        awaitSpeaker: outcome,
        retireHead: outcome,
      }),
    });
    const revision = f.get().revision;
    await assert.rejects(
      api.useServiceHub(req(f, { code: 'H2', deviceId: 'HUB-STAND-201' })),
      (e) => e.code === code,
    );
    assert.equal(f.get().revision, revision);
    assert.equal(rowOf(f).bound?.H2, undefined);
    await f.api.confirmSpeakerApp(req(f, { code: 'H1' }));
    await assert.rejects(
      api.confirmSpeakerSerial(req(f, { code: 'H1', sn: 'S' })),
      (e) => e.code === code,
    );
    assert.equal(
      headBindingView(f.get(), rowOf(f), 'w2', 'H1', { accounts: DEMO_ACCOUNTS }).speaker
        .serialConfirmed,
      null,
    );
    await f.api.useServiceHub(req(f, { code: 'H2', deviceId: 'HUB-STAND-201' }));
    const before = f.read();
    await assert.rejects(
      api.returnHeadDevice(req(f, { code: 'H2', disposition: 'broken' })),
      (e) => e.code === code,
    );
    assert.deepEqual(f.get(), before);
  }
});

test('HTTP contract publishes only standard operations, demo emulation stays local', () => {
  for (const [name, path] of Object.entries(headBindingRoutes)) {
    assert.equal(applicationRoutes[name], path);
  }
  assert.ok(Object.keys(applicationRoutes).every((name) => !name.startsWith('demo')));
  const http = registryForWorkspace(
    { mode: 'http', getHeadBinding: async () => ({}) },
    { selectedObjectId: 'o1' },
  );
  assert.equal(http.demoSpeakerPhrase, undefined);
  assert.equal(typeof http.getHeadBinding, 'function');
});

function memory() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}

test('demo application API takes the technician from the session and checks the object', async () => {
  const storage = memory();
  const app = createDemoApplicationApi(storage);
  await app.switchDemoAccount({ actorId: 'w2' });
  const { revision } = await app.getRegistry({ objectId: 'o1' });
  // a4 у w2 на паузе: продолжить штатно, затем привязать колонку.
  const work = createWorkSessionMethods({
    read: () => JSON.parse(storage.getItem('smarthome-sdds-registry-v1')),
    save: () => {},
    ApiError: E,
  });
  assert.ok(work);
  const view = await app.getHeadBinding({ objectId: 'o1', rowId: 'a4', code: 'H1' });
  assert.equal(view.view.demo, true);
  await assert.rejects(
    app.confirmSpeakerApp({
      objectId: 'o1',
      rowId: 'a4',
      code: 'H1',
      expectedRevision: revision,
      actorId: 'w1',
    }),
    (e) => e.code === 'FORBIDDEN',
  );
  await assert.rejects(
    app.confirmSpeakerApp({
      objectId: 'o1',
      rowId: 'nope',
      code: 'H1',
      expectedRevision: revision,
    }),
    (e) => e.code === 'NOT_FOUND',
  );
  await app.switchDemoAccount({ actorId: 'engineer' });
  await assert.rejects(
    app.getHeadBinding({ objectId: 'o1', rowId: 'a4', code: 'H1' }),
    (e) => e.code === 'FORBIDDEN',
  );
});

// Штатный путь без учебного комплекта: опубликованный «Однокомнатная» v2 (H1 колонка) из
// initialRegistryState(); квартира a2 назначена Наладчику 2 (у него a4 на паузе).

function standard() {
  const state = ensureUsersObjectState(initialRegistryState());
  state.rows.find((row) => row.id === 'a2').worker = 'w2';
  let current = state;
  const read = () => structuredClone(current);
  const save = (next) => {
    current = structuredClone(next);
  };
  const deps = { read, save, ApiError: E };
  return {
    get: () => current,
    start: createAssemblyStartMethods(deps),
    marking: createHeadMarkingMethods(deps),
    api: createHeadBindingMethods({
      ...deps,
      gateway: createDemoHeadGateway(),
      accounts: DEMO_ACCOUNTS,
    }),
    demo: createHeadBindingDemoMethods(deps),
  };
}
const r2 = (f, extra = {}) => ({
  role: 'tech',
  actorId: 'w2',
  rowId: 'a2',
  expectedRevision: f.get().revision,
  ...extra,
});
const a2 = (f) => f.get().rows.find((r) => r.id === 'a2');

test('standard start freezes the v8.12 head plan; bind → identity → marking closes the stage', async () => {
  const f = standard();
  const manifest = assemblyManifest(a2(f), f.get().templates);
  assert.equal(manifest.reason, '');
  await f.start.startAssembly(
    r2(f, {
      token: manifest.token,
      confirmations: Object.fromEntries(preparationChecks.map(({ key }) => [key, true])),
    }),
  );
  assert.deepEqual(a2(f).assemblyStart.headPlan, {
    schema: 1,
    source: 'v8.12-system-minimum',
    heads: [
      {
        code: 'H1',
        model: 'speaker',
        kind: 'speaker',
        required: ['binding', 'identity', 'marking'],
      },
    ],
  });
  assert.equal(a2(f).snapshot?.headCheckPlan, undefined, 'template is not given a hidden plan');
  let stage = headStageState(f.get(), a2(f), 'w2');
  assert.equal(stage.reason, '');
  assert.deepEqual(stage.checks, []);
  assert.equal(stage.ready, false);
  await f.api.confirmSpeakerApp(r2(f, { code: 'H1' }));
  await f.api.confirmSpeakerSerial(r2(f, { code: 'H1', sn: 'SN-BOX-1' }));
  await f.demo.demoSpeakerPhrase(r2(f, { code: 'H1' }));
  const identity = headIdentityState(f.get(), a2(f), 'w2', 'H1');
  assert.equal(identity.reason, '');
  await f.start.confirmHeadIdentity(
    r2(f, { code: 'H1', expectedBinding: identity.token, confirmed: true }),
  );
  assert.equal(a2(f).phase ?? 'heads', 'heads');
  await f.marking.confirmHeadMarking(
    r2(f, {
      code: 'H1',
      expectedBinding: identity.token,
      printed: true,
      deviceLabel: true,
      slotLabel: true,
    }),
  );
  assert.equal(a2(f).phase, 'devices');
  assert.equal(a2(f).headStageHistory.at(-1).to, 'devices');
  stage = headStageState(f.get(), a2(f), 'w2');
  assert.notEqual(stage.reason, '');
  await assert.rejects(
    f.api.returnHeadDevice(r2(f, { code: 'H1' })),
    /только на этапе головных устройств/,
  );
});

test('frozen plan must match the snapshot heads; started flats without a plan stay blocked', () => {
  const f = standard();
  const row = a2(f);
  Object.assign(row, { started: true, paused: false, assemblyStart: { token: 'x' } });
  assert.equal(
    headStageState(f.get(), row, 'w2').reason,
    'Нет поддерживаемого плана обязательных проверок Hn',
  );
  row.assemblyStart.headPlan = {
    schema: 1,
    source: 'v8.12-system-minimum',
    heads: [
      {
        code: 'H1',
        model: 'speaker2',
        kind: 'speaker',
        required: ['binding', 'identity', 'marking'],
      },
    ],
  };
  assert.equal(headStageState(f.get(), row, 'w2').reason, 'План не покрывает все головные позиции');
  row.assemblyStart.headPlan.heads[0] = { code: 'H1', model: 'speaker', required: ['binding'] };
  assert.equal(headStageState(f.get(), row, 'w2').reason, 'Повреждён план обязательных проверок');
});

test('missing identifiers, foreign serial or wrong model never create a binding', async () => {
  for (const [event, message] of [
    [{ deviceId: '' }, /Device ID, S\/N и модель/],
    [{ sn: '' }, /Device ID, S\/N и модель/],
    [{ model: '' }, /Device ID, S\/N и модель/],
    [{ sn: 'SN-OTHER' }, /не совпадает с введённым/],
    [{ model: 'speaker2' }, /Модель не соответствует позиции/],
    [{ deviceId: 'HUB-STAND-201' }, null],
  ]) {
    const f = fixture();
    await f.api.confirmSpeakerApp(req(f, { code: 'H1' }));
    await f.api.confirmSpeakerSerial(req(f, { code: 'H1', sn: 'SN-1' }));
    if (!message) {
      await f.api.useServiceHub(req(f, { code: 'H2', deviceId: 'HUB-STAND-201' }));
    }
    const revision = f.get().revision;
    await assert.rejects(
      f.demo.demoSpeakerPhrase(req(f, { code: 'H1', event })),
      message || /уже назначен/,
    );
    assert.equal(f.get().revision, revision);
    assert.equal(rowOf(f).bound?.H1, undefined);
    assert.equal(headIdentityState(f.get(), rowOf(f), 'w2', 'H1').binding, null);
  }
  const g = fixture();
  const state = g.get();
  state.headServiceAccounts = {
    w2: {
      registered: true,
      email: 'e',
      home: { name: 'Дом', hubs: [{ deviceId: 'HUB-X', sn: '', model: 'hub' }] },
    },
  };
  g.save(state);
  await assert.rejects(
    g.api.useServiceHub(req(g, { code: 'H2', deviceId: 'HUB-X' })),
    /Device ID, S\/N и модель хаба/,
  );
  // Модель экземпляра, отличная от позиции, блокирует и сверку (существующее правило).
  const h = fixture();
  await h.api.useServiceHub(req(h, { code: 'H2', deviceId: 'HUB-STAND-201' }));
  const broken = h.get();
  broken.rows.find((r) => r.id === 'a4').headBindings.H2.model = 'speaker';
  assert.equal(
    headIdentityState(
      broken,
      broken.rows.find((r) => r.id === 'a4'),
      'w2',
      'H2',
    ).reason,
    'Модель не соответствует позиции',
  );
});
