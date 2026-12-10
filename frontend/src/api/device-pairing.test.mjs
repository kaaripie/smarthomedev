import { unpackStoredKitState } from './kit-lifecycle.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  devicePairingView,
  devicePositionDone,
  finishFlowAdapter,
  PAIRING_TEXT,
  statusElsewhere,
} from './device-pairing.mjs';
import {
  createDemoDevicePairingApi,
  createDemoPairingGateway,
  devicePairingDemoState,
} from '../demo/device-pairing-demo.mjs';
import { createDemoApplicationApi } from '../demo/application-api.mjs';

const KEY = 'smarthome-sdds-registry-v1';

function memory(state) {
  const data = new Map([[KEY, JSON.stringify(state)]]);
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    dump: () => unpackStoredKitState(JSON.parse(data.get(KEY))),
  };
}

function setup(options) {
  const storage = memory(devicePairingDemoState(5));
  const gateway = createDemoPairingGateway(options);
  const api = createDemoDevicePairingApi(storage, gateway);
  const rev = () => storage.dump().revision;
  const row = (id = 'a3') => storage.dump().rows.find((item) => item.id === id);
  const session = () => storage.dump().pairingSearches.o1;
  const base = { role: 'tech', actorId: 'w1', rowId: 'a3' };
  const start = (code) => api.startDevicePairing({ ...base, code, expectedRevision: rev() });
  const emit = (code, model) =>
    api.demoEmitPairingDevice({ rowId: 'a3', code, model, expectedRevision: rev() });
  return { storage, gateway, api, rev, row, session, base, start, emit };
}
test('списанный прибор нельзя заново назначить ни по ID, ни по серийному номеру', async () => {
  const t = setup();
  await t.start('S1');
  await t.emit('S1');
  const binding = t.row().deviceBindings.S1;
  await t.api.rejectPairedDevice({
    ...t.base,
    code: 'S1',
    disposition: 'broken',
    expectedRevision: t.rev(),
  });
  assert.equal(t.storage.dump().retiredDevices[0].deviceId, binding.deviceId);
  await t.start('S1');
  const session = t.session();
  for (const patch of [{}, { deviceId: 'new-platform-id' }]) {
    const r = await t.api.demoDeliverPairingEvent({
      ...binding,
      ...patch,
      sessionId: session.id,
      headDeviceId: session.headDeviceId,
    });
    assert.equal(r.outcome, 'retired');
    assert.equal(t.row().bound.S1, undefined);
  }
});

test('demo kit: one search already runs in the object on another apartment', () => {
  const { storage } = setup();
  const state = storage.dump();
  const view = devicePairingView(
    state,
    state.rows.find((r) => r.id === 'a3'),
    'w1',
  );
  assert.equal(view.reason, '');
  const s1 = view.positions.find((p) => p.code === 'S1');
  assert.equal(s1.status, 'Не назначен');
  assert.equal(s1.searchHere, false);
  assert.deepEqual(s1.searchElsewhere, { head: 'H1', number: '202' });
  assert.equal(statusElsewhere('H1', '202'), 'Поиск на другой голове: H1 · кв. 202');
  assert.equal(view.counters.total, 3);
});

test('starting a search stops the previous one in the object: never two active', async () => {
  const t = setup();
  await t.start('S1');
  const state = t.storage.dump();
  const active = Object.values(state.pairingSearches).filter((s) => s.active);
  assert.equal(active.length, 1);
  assert.equal(t.session().rowId, 'a3');
  assert.equal(t.session().head, 'H1');
  assert.deepEqual(
    t.gateway.calls.map(([kind]) => kind),
    ['cancel', 'start'],
  );
  assert.ok(t.row('a4').pairingHistory.some((h) => h.text === PAIRING_TEXT.previousStopped));
  assert.ok(t.row().pairingHistory.some((h) => h.text === PAIRING_TEXT.started));
  // запуск на H2 останавливает H1
  await t.start('Ws1');
  assert.equal(t.session().head, 'H2');
  assert.equal(Object.values(t.storage.dump().pairingSearches).filter((s) => s.active).length, 1);
});

test('unknown stop result: new search is not opened and nothing is written', async () => {
  const t = setup({ cancel: 'unknown' });
  const before = JSON.stringify(t.storage.dump());
  await assert.rejects(t.start('S1'), (error) => {
    assert.equal(error.code, 'OUTCOME_UNKNOWN');
    assert.match(error.message, /не подтверждена\. Новый поиск не запущен/);
    return true;
  });
  assert.equal(JSON.stringify(t.storage.dump()), before);
});

test('found device takes the expected position and the search stops automatically', async () => {
  const t = setup();
  await t.start('S1');
  const result = await t.emit('S1');
  assert.equal(result.outcome, 'bound');
  assert.equal(result.code, 'S1');
  const row = t.row();
  assert.equal(row.bound.S1, row.deviceBindings.S1.deviceId);
  assert.equal(row.deviceBindings.S1.model, 'SBDV-00200-white');
  assert.equal(row.deviceBindings.S1.head, 'H1');
  assert.equal(t.session().active, false);
  assert.equal(t.session().stopReason, 'found');
  const texts = row.pairingHistory.map((h) => h.text);
  assert.ok(texts.includes('Устройство найдено и подключено к H1'));
  assert.ok(texts.includes(PAIRING_TEXT.autoStopped));
  // следующий прибор требует нового запуска
  await assert.rejects(t.emit('S2'), /Поиск не запущен/);
  assert.equal(devicePositionDone(t.storage.dump(), row, 'S1'), false);
});

test('active search blocks pause until exactly three minutes; late results cannot bind', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const storage = memory(devicePairingDemoState(5));
  const api = createDemoApplicationApi(storage);
  await api.switchDemoAccount({ actorId: 'w1' });
  const rev = () => storage.dump().revision;
  await api.startDevicePairing({
    role: 'tech',
    actorId: 'w1',
    rowId: 'a3',
    code: 'S1',
    expectedRevision: rev(),
  });
  const sessionId = storage.dump().pairingSearches.o1.id;
  const headDeviceId = storage.dump().pairingSearches.o1.headDeviceId;
  const pause = () =>
    api.changeWorkSession({
      role: 'tech',
      actorId: 'w1',
      rowId: 'a3',
      action: 'pause',
      expectedRevision: rev(),
    });
  t.mock.timers.tick(179999);
  await assert.rejects(pause(), /Дождитесь завершения поиска или операции/);
  t.mock.timers.tick(1);
  await pause();
  assert.equal((await api.getRegistry()).pairingSearches.o1.active, false);
  let state;
  // запоздалое событие той же сессии
  const late = await api.demoDeliverPairingEvent({
    sessionId,
    headDeviceId,
    deviceId: 'DEV-LATE-1',
    model: 'SBDV-00200-white',
    sn: 'SN-LATE-1',
  });
  assert.equal(late.outcome, 'late');
  state = storage.dump();
  const row = state.rows.find((r) => r.id === 'a3');
  assert.equal(row.bound.S1, undefined);
  assert.equal(row.deviceBindings?.S1, undefined);
  // на паузе привязка и запуск запрещены
  await assert.rejects(
    api.startDevicePairing({
      role: 'tech',
      actorId: 'w1',
      rowId: 'a3',
      code: 'S1',
      expectedRevision: rev(),
    }),
    (error) => error.code === 'BLOCKED' && error.message === PAIRING_TEXT.paused,
  );
  await assert.rejects(
    api.demoAddExtraDevice({ rowId: 'a3', actorId: 'w1', expectedRevision: rev() }),
    (error) => error.message === PAIRING_TEXT.paused,
  );
  // продолжение не перезапускает поиск
  await api.changeWorkSession({
    role: 'tech',
    actorId: 'w1',
    rowId: 'a3',
    action: 'resume',
    expectedRevision: rev(),
  });
  assert.equal(storage.dump().pairingSearches.o1.active, false);
});

test('event arriving while paused (session still marked active) is rejected', async () => {
  const t = setup();
  await t.start('S1');
  const state = t.storage.dump();
  // имитируем потерю стопа: квартира на паузе, сессия ещё числится активной
  state.rows.find((r) => r.id === 'a3').paused = true;
  t.storage.setItem(KEY, JSON.stringify(state));
  const result = await t.api.demoDeliverPairingEvent({
    sessionId: state.pairingSearches.o1.id,
    headDeviceId: state.pairingSearches.o1.headDeviceId,
    deviceId: 'DEV-X',
    model: 'SBDV-00200-white',
  });
  assert.equal(result.outcome, 'not-in-work');
  assert.equal(t.row().bound.S1, undefined);
  assert.equal(t.session().active, false);
});

test('incompatible model does not take a position and appears as an extra', async () => {
  const t = setup();
  await t.start('S1');
  const result = await t.emit('S1', 'SBDV-00154');
  assert.equal(result.outcome, 'extra');
  const row = t.row();
  assert.equal(row.bound.S1, undefined);
  assert.equal(row.pairingExtras.length, 1);
  assert.equal(t.session().active, true, 'поиск продолжается до совместимого прибора');
  await t.api.removeExtraDevice({
    ...t.base,
    deviceId: row.pairingExtras[0].deviceId,
    expectedRevision: t.rev(),
  });
  assert.equal(t.row().pairingExtras.length, 0);
  assert.ok(t.row().pairingHistory.some((h) => h.text === PAIRING_TEXT.extraRemoved));
});

test('repeated device ID never creates a duplicate binding', async () => {
  const t = setup();
  await t.start('S1');
  await t.emit('S1');
  const id = t.row().bound.S1;
  await t.start('S2');
  const s = t.session();
  const result = await t.api.demoDeliverPairingEvent({
    sessionId: s.id,
    headDeviceId: s.headDeviceId,
    deviceId: id,
    model: 'SBDV-00197-white',
  });
  assert.equal(result.outcome, 'duplicate');
  assert.equal(t.row().bound.S2, undefined);
  assert.equal(t.session().active, true);
});

test('several compatible free positions are not assigned at random', async () => {
  const state = devicePairingDemoState(5);
  const row = state.rows.find((r) => r.id === 'a3');
  row.snapshot.positions.push({
    code: 'S3',
    type: 'S',
    model: 'SBDV-00200-white',
    name: 'Свет коридора',
    parent: 'H1',
    room: 'r1',
  });
  const storage = memory(state);
  const api = createDemoDevicePairingApi(storage, createDemoPairingGateway());
  const rev = () => storage.dump().revision;
  await api.startDevicePairing({
    role: 'tech',
    actorId: 'w1',
    rowId: 'a3',
    code: 'S2',
    expectedRevision: rev(),
  });
  const result = await api.demoEmitPairingDevice({
    rowId: 'a3',
    code: 'S2',
    model: 'SBDV-00200-white',
    expectedRevision: rev(),
  });
  assert.equal(result.outcome, 'ambiguous');
  const after = storage.dump().rows.find((r) => r.id === 'a3');
  assert.equal(after.bound.S1, undefined);
  assert.equal(after.bound.S3, undefined);
});

test('head change stops the search (head-unavailable)', async () => {
  const t = setup();
  await t.start('S1');
  const state = t.storage.dump();
  const s = state.pairingSearches.o1;
  state.rows.find((r) => r.id === 'a3').bound.H1 = 'other-head';
  t.storage.setItem(KEY, JSON.stringify(state));
  const result = await t.api.demoDeliverPairingEvent({
    sessionId: s.id,
    headDeviceId: s.headDeviceId,
    deviceId: 'DEV-Y',
    model: 'SBDV-00200-white',
  });
  assert.equal(result.outcome, 'head-unavailable');
  assert.equal(t.session().stopReason, 'head-unavailable');
});

test('«Не то устройство» unbinds, keeps the search; unknown detach changes nothing', async () => {
  const t = setup();
  await t.start('S1');
  await t.emit('S1');
  await t.start('S2');
  await t.api.rejectPairedDevice({ ...t.base, code: 'S1', expectedRevision: t.rev() });
  const row = t.row();
  assert.equal(row.bound.S1, undefined);
  assert.equal(row.deviceBindings.S1, undefined);
  assert.ok(row.pairingHistory.some((h) => h.text === PAIRING_TEXT.reset && h.detail === 'S1'));
  assert.equal(t.session().active, true);

  const u = setup({ detach: 'unknown' });
  await u.start('S1');
  await u.emit('S1');
  const before = JSON.stringify(u.storage.dump());
  await assert.rejects(
    u.api.rejectPairedDevice({ ...u.base, code: 'S1', expectedRevision: u.rev() }),
    (error) => error.code === 'OUTCOME_UNKNOWN',
  );
  assert.equal(JSON.stringify(u.storage.dump()), before);
  await assert.rejects(
    u.api.rejectPairedDevice({
      ...u.base,
      code: 'S1',
      disposition: 'broken',
      expectedRevision: u.rev(),
    }),
    (error) => error.code === 'OUTCOME_UNKNOWN',
  );
  assert.equal(JSON.stringify(u.storage.dump()), before);
});

test('manual stop; forbidden for other roles, other technicians and wrong stage', async () => {
  const t = setup();
  await t.start('S1');
  await t.api.stopDevicePairing({ ...t.base, expectedRevision: t.rev() });
  assert.equal(t.session().active, false);
  assert.equal(t.session().stopReason, 'manual');
  assert.ok(t.row().pairingHistory.some((h) => h.text === PAIRING_TEXT.stopped));
  await assert.rejects(
    t.api.startDevicePairing({ ...t.base, role: 'rp', code: 'S1', expectedRevision: t.rev() }),
    (error) => error.code === 'FORBIDDEN',
  );
  await assert.rejects(
    t.api.startDevicePairing({ ...t.base, actorId: 'w2', code: 'S1', expectedRevision: t.rev() }),
    (error) => error.code === 'BLOCKED',
  );
  await assert.rejects(
    t.api.startDevicePairing({ ...t.base, code: 'H1', expectedRevision: t.rev() }),
    (error) => error.code === 'VALIDATION',
  );
  await assert.rejects(
    t.api.startDevicePairing({ ...t.base, code: 'S1', expectedRevision: t.rev() - 1 }),
    (error) => error.code === 'CONFLICT',
  );
  const state = t.storage.dump();
  state.rows.find((r) => r.id === 'a3').phase = 'heads';
  t.storage.setItem(KEY, JSON.stringify(state));
  await assert.rejects(
    t.start('S1'),
    (error) => error.message === 'Подключение устройств доступно на этапе «Устройства»',
  );
});

test('search cannot start through an unbound head', async () => {
  const state = devicePairingDemoState(5);
  const row = state.rows.find((r) => r.id === 'a3');
  delete row.headBindings.H2;
  delete row.bound.H2;
  const storage = memory(state);
  const api = createDemoDevicePairingApi(storage, createDemoPairingGateway());
  await assert.rejects(
    api.startDevicePairing({
      role: 'tech',
      actorId: 'w1',
      rowId: 'a3',
      code: 'Ws1',
      expectedRevision: 5,
    }),
    /Сначала привяжите H2/,
  );
});

test('registry projection carries search sessions without actor and UD identifiers', async () => {
  const storage = memory(devicePairingDemoState(10));
  const api = createDemoApplicationApi(storage);
  const registry = await api.getRegistry();
  assert.deepEqual(Object.keys(registry.pairingSearches), ['o1']);
  const session = registry.pairingSearches.o1;
  assert.equal(session.rowId, 'a4');
  assert.equal(session.active, true);
  assert.equal(session.actorId, undefined);
  assert.equal(session.headDeviceId, undefined);
  const view = devicePairingView(
    registry,
    registry.rows.find((r) => r.id === 'a3'),
    'w1',
  );
  assert.deepEqual(view.positions[0].searchElsewhere, { head: 'H1', number: '202' });
});

test('«Не то устройство» invalidates finish results; adapter exposes pure predicates', async () => {
  const t = setup();
  await t.start('S1');
  await t.emit('S1');
  const dumped = t.storage.dump();
  const a3 = dumped.rows.find((r) => r.id === 'a3');
  a3.finalChecks = { stale: true };
  a3.packing = { stale: true };
  a3.deviceChecks = { S1: { done: true }, 'S1~1': { done: true }, S2: { done: true } };
  t.storage.setItem(KEY, JSON.stringify(dumped));
  // Флаг done без фактических проверок UC-08 не делает позицию завершённой.
  assert.equal(finishFlowAdapter.positionDone(dumped, a3, 'S1'), false);
  await t.api.rejectPairedDevice({ ...t.base, code: 'S1', expectedRevision: t.rev() });
  const row = t.row();
  assert.equal(row.finalChecks, undefined);
  assert.equal(row.packing, undefined);
  assert.deepEqual(Object.keys(row.deviceChecks), ['S2']);
  assert.equal(finishFlowAdapter.positionDone(t.storage.dump(), row, 'S1'), false);
  assert.deepEqual(finishFlowAdapter.extras(t.storage.dump(), row), []);

  const calls = [];
  const storage = memory(devicePairingDemoState(5));
  const api = createDemoDevicePairingApi(storage, createDemoPairingGateway(), {
    invalidateFinish: (r) => calls.push(r.id),
  });
  const rev = () => storage.dump().revision;
  const base = { role: 'tech', actorId: 'w1', rowId: 'a3' };
  await api.startDevicePairing({ ...base, code: 'S1', expectedRevision: rev() });
  await api.demoEmitPairingDevice({ rowId: 'a3', code: 'S1', expectedRevision: rev() });
  await api.rejectPairedDevice({ ...base, code: 'S1', expectedRevision: rev() });
  assert.deepEqual(calls, ['a3']);
});
