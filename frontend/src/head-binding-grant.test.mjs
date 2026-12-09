// UC-06 × совмещённый РП+наладчик: доступ к привязке Hn — единый доверенный грант наладчика
// на объекте (как startAssembly/workCommands), а не основная роль навигации.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationApi, createLazyApplicationApi } from './api/application.mjs';
import { assemblyManifest, preparationChecks } from './api/assembly-start.mjs';
import { initialRegistryState } from './demo/initial-state.mjs';
import { createHttpApplicationApi } from './api/http-application.mjs';
import { headBindingRoutes, HEAD_BINDING_DEMO_METHODS } from './api/head-binding.mjs';
import { ensureUsersObjectState } from './users_object/methods.mjs';
import { registryForWorkspace } from './cabinet-route.mjs';

const key = 'smarthome-sdds-registry-v1',
  scope = { objectId: 'o1' };
const stored = (storage) => JSON.parse(storage.getItem(key));
function fixture({ hub = false } = {}) {
  const state = initialRegistryState();
  const a2 = state.rows.find((row) => row.id === 'a2');
  a2.worker = null;
  if (hub) {
    // Тот же стандартный снимок «Двухкомнатная» v1 (H1 speaker, H2 hub, H3 speaker2), что у a4.
    const a4 = state.rows.find((row) => row.id === 'a4');
    Object.assign(a2, { tpl: a4.tpl, version: a4.version, snapshot: structuredClone(a4.snapshot) });
  }
  const data = new Map([[key, JSON.stringify(state)]]);
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
}
async function enter(api, actorId) {
  await api.switchDemoAccount({ actorId });
  const workspace = await api.getWorkspace(scope),
    bound = registryForWorkspace(api, workspace);
  return { workspace, bound, dto: await bound.getRegistry() };
}
// РП+наладчик rp2 назначает квартиру a2 себе обычным назначением и начинает сборку.
async function startedByRp2(storage, api) {
  const { workspace, bound } = await enter(api, 'rp2');
  assert.equal(workspace.role, 'rp');
  const preview = await bound.previewAssignment({ kind: 'worker', ids: ['a2'] });
  await bound.assign({
    kind: 'worker',
    ids: ['a2'],
    targetId: 'rp2',
    expectedRevision: preview.revision,
  });
  const dto = await bound.getRegistry(),
    row = dto.rows.find((r) => r.id === 'a2');
  assert.equal(dto.technician.work, true);
  await bound.startAssembly({
    rowId: 'a2',
    token: assemblyManifest(row, dto.templates).token,
    expectedRevision: dto.revision,
    confirmations: Object.fromEntries(preparationChecks.map((c) => [c.key, true])),
  });
  return bound;
}
const rev = async (bound) => (await bound.getRegistry()).revision;

test('RP+tech: own assigned apartment — getHeadBinding, full speaker command chain and demo buttons', async () => {
  const storage = fixture(),
    api = await createApplicationApi({ mode: 'demo', storage });
  const bound = await startedByRp2(storage, api);
  const base = { rowId: 'a2', code: 'H1' };
  const { view } = await bound.getHeadBinding(base);
  assert.equal(view.kind, 'speaker');
  assert.equal(view.reason, '');
  // Полноценные API-команды (без демо-кнопок) проходят по гранту наладчика.
  await bound.confirmSpeakerApp({ ...base, expectedRevision: await rev(bound) });
  await bound.confirmSpeakerSerial({ ...base, sn: 'SN-RP2', expectedRevision: await rev(bound) });
  await bound.reopenSpeakerSerial({ ...base, expectedRevision: await rev(bound) });
  await bound.confirmSpeakerSerial({ ...base, sn: 'SN-RP2', expectedRevision: await rev(bound) });
  // Демо-кнопка эмуляции события УД — тот же грант.
  await bound.demoSpeakerPhrase({ ...base, expectedRevision: await rev(bound) });
  let row = stored(storage).rows.find((r) => r.id === 'a2');
  assert.equal(row.headBindings.H1.status, 'confirmed');
  assert.equal(row.headBindings.H1.by, 'rp2');
  assert.equal(row.bound.H1, row.headBindings.H1.deviceId);
  assert.ok(row.headBindingHistory.every((item) => item.actorId === 'rp2'));
  await bound.returnHeadDevice({ ...base, expectedRevision: await rev(bound) });
  row = stored(storage).rows.find((r) => r.id === 'a2');
  assert.equal(row.bound?.H1, undefined);
});

test('RP+tech hub: demo account/home/hub buttons, then the real useServiceHub command', async () => {
  const storage = fixture({ hub: true }),
    api = await createApplicationApi({ mode: 'demo', storage });
  const bound = await startedByRp2(storage, api);
  const base = { rowId: 'a2', code: 'H2' };
  let { view } = await bound.getHeadBinding(base);
  assert.equal(view.kind, 'hub');
  // Сервисный аккаунт rp2 в демо не зарегистрирован (demoSalut v8.12).
  assert.equal(view.hub.registered, false);
  await bound.demoRegisterServiceAccount({ ...base, expectedRevision: await rev(bound) });
  await bound.demoCreateServiceHome({ ...base, expectedRevision: await rev(bound) });
  ({ view } = await bound.getHeadBinding(base));
  assert.equal(view.hub.hubs.length, 1);
  const discovered = view.hub.hubs[0];
  const added = await bound.demoAddServiceHub({ ...base, expectedRevision: await rev(bound) });
  ({ view } = await bound.getHeadBinding(base));
  assert.equal(view.hub.hubs.length, 2);
  assert.ok(view.hub.hubs.some((item) => item.deviceId === discovered.deviceId));
  const hub = view.hub.hubs.find((item) => item.deviceId === added.deviceId);
  assert.ok(hub && hub.deviceId !== discovered.deviceId);
  await bound.useServiceHub({
    ...base,
    deviceId: hub.deviceId,
    expectedRevision: await rev(bound),
  });
  const row = stored(storage).rows.find((r) => r.id === 'a2');
  assert.equal(row.bound.H2, hub.deviceId);
  assert.equal(row.headBindings.H2.by, 'rp2');
});

test('plain RP/admin, dev/manager and client-forged role/actorId are FORBIDDEN without writes', async () => {
  const storage = fixture(),
    api = await createApplicationApi({ mode: 'demo', storage });
  await startedByRp2(storage, api);
  const before = storage.getItem(key);
  for (const actor of ['rp', 'admin', 'dev', 'manager']) {
    await api.switchDemoAccount({ actorId: actor });
    for (const extra of [{}, { role: 'tech' }, { actorId: 'rp2' }, { roles: ['tech'] }]) {
      for (const name of [
        'getHeadBinding',
        'confirmSpeakerApp',
        'demoSpeakerPhrase',
        'returnHeadDevice',
      ]) {
        await assert.rejects(
          api[name]({
            ...scope,
            rowId: 'a2',
            code: 'H1',
            expectedRevision: stored(storage).revision,
            ...extra,
          }),
          (error) => ['FORBIDDEN', 'NOT_FOUND'].includes(error.code),
          `${actor} ${name} ${JSON.stringify(extra)}`,
        );
      }
    }
  }
  assert.equal(storage.getItem(key), before);
});

test('another technician on someone else’s assigned apartment is blocked by the domain', async () => {
  const storage = fixture(),
    api = await createApplicationApi({ mode: 'demo', storage });
  await startedByRp2(storage, api);
  const { bound } = await enter(api, 'w2');
  const { view } = await bound.getHeadBinding({ rowId: 'a2', code: 'H1' });
  assert.equal(view.reason, 'Действие доступно только назначенному наладчику');
  const before = storage.getItem(key);
  for (const name of ['confirmSpeakerApp', 'demoSpeakerPhrase', 'returnHeadDevice'])
    await assert.rejects(
      bound[name]({ rowId: 'a2', code: 'H1', expectedRevision: stored(storage).revision }),
      { code: 'BLOCKED' },
    );
  assert.equal(storage.getItem(key), before);
});

test('revoking tech from RP+tech fails closed for head binding', async () => {
  const storage = fixture(),
    api = await createApplicationApi({ mode: 'demo', storage });
  const bound = await startedByRp2(storage, api);
  const next = stored(storage);
  next.people.find((p) => p.id === 'rp2').roles = ['rp'];
  storage.setItem(key, JSON.stringify(ensureUsersObjectState(next)));
  await assert.rejects(bound.getHeadBinding({ rowId: 'a2', code: 'H1' }), { code: 'FORBIDDEN' });
  await assert.rejects(
    bound.confirmSpeakerApp({ rowId: 'a2', code: 'H1', expectedRevision: next.revision }),
    { code: 'FORBIDDEN' },
  );
});

test('HTTP: head-binding commands never send client role/actorId; demo* is not published', async () => {
  const session = { actorId: 'u', role: 'rp', displayName: 'U', csrfToken: 'c' };
  const calls = [];
  const api = createHttpApplicationApi({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      const body = url.endsWith('/session') ? session : { revision: 2, view: {} };
      return new Response(JSON.stringify(body), { status: 200 });
    },
  });
  await api.confirmSpeakerApp({
    rowId: 'a2',
    code: 'H1',
    role: 'tech',
    actorId: 'w1',
    roles: ['tech'],
    expectedRevision: 1,
  });
  const sent = calls.find((c) => c.url.endsWith(headBindingRoutes.confirmSpeakerApp));
  assert.deepEqual(JSON.parse(sent.options.body), { rowId: 'a2', code: 'H1', expectedRevision: 1 });
  for (const name of HEAD_BINDING_DEMO_METHODS) {
    assert.equal(typeof api[name], 'undefined', name);
    assert.equal(Object.hasOwn(headBindingRoutes, name), false, name);
    assert.equal(typeof createLazyApplicationApi({ mode: 'http' })[name], 'undefined', name);
  }
});
