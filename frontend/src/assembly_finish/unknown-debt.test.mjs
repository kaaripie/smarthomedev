import { unpackStoredKitState } from '../api/kit-lifecycle.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { devicePositions, pairingSession } from '../api/device-pairing.mjs';
import {
  createDemoDevicePairingApi,
  createDemoPairingGateway,
  devicePairingDemoState,
} from '../demo/device-pairing-demo.mjs';
import { deviceCheckView, positionDone, resetDeviceResults } from '../api/device-checks.mjs';
import { finishFlowAdapterFrom, finishGate } from './projection.mjs';
import { finishFlowAdapter } from '../api/device-pairing.mjs';

// Решение root для среза: неизвестный исход применения настроек — «требуется сверка» конкретного
// экземпляра, а не брак. Замена другим экземпляром разрешена и не наследует старый результат;
// возврат прежнего deviceId, сброс позиции и перезагрузка долг не снимают.
const KEY = 'smarthome-sdds-registry-v1';
const flow = finishFlowAdapterFrom(finishFlowAdapter);

function setup() {
  const data = new Map([[KEY, JSON.stringify(devicePairingDemoState(5))]]);
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  const dump = () => unpackStoredKitState(JSON.parse(data.get(KEY)));
  const outcomes = [];
  const gateway = createDemoPairingGateway({ settings: () => outcomes.shift() || 'applied' });
  // «Перезагрузка»: новый экземпляр API поверх того же хранилища.
  let api = createDemoDevicePairingApi(storage, gateway);
  const reload = () => {
    api = createDemoDevicePairingApi(storage, gateway);
  };
  const rev = () => dump().revision;
  const row = () => dump().rows.find((r) => r.id === 'a3');
  const call = (name, input = {}) =>
    api[name]({ role: 'tech', actorId: 'w1', rowId: 'a3', ...input, expectedRevision: rev() });
  const view = (code) => {
    const state = dump();
    const r = state.rows.find((x) => x.id === 'a3');
    return deviceCheckView(
      state,
      r,
      'w1',
      devicePositions(r, state.templates).find((p) => p.code === code),
    );
  };
  const apply = async (code) => {
    await call('applyDeviceSettings', { code });
    await api.settleDeviceOperations();
  };
  const emit = async (code) => {
    await call('startDevicePairing', { code });
    await api.demoEmitPairingDevice({ rowId: 'a3', code, expectedRevision: rev() });
  };
  const deliver = async (code, deviceId, model) => {
    await call('startDevicePairing', { code });
    const state = dump();
    const session = pairingSession(
      state,
      state.rows.find((r) => r.id === 'a3'),
    );
    await api.demoDeliverPairingEvent({
      sessionId: session.id,
      headDeviceId: session.headDeviceId,
      deviceId,
      model,
      sn: 'SN-' + deviceId,
    });
  };
  return { dump, row, call, view, apply, emit, deliver, reload, outcomes, gateway, data };
}

const settingsCalls = (t) => t.gateway.calls.filter(([kind]) => kind === 'settings').length;

test('unknown: замена другим экземпляром работает, возврат прежнего deviceId долг не обходит', async () => {
  const t = setup();
  await t.emit('S2');
  const old = t.row().bound.S2;
  const model = t.row().deviceBindings.S2.model;
  t.outcomes.push('unknown');
  await t.apply('S2');
  assert.equal(t.dump().deviceSettingsUnknown[old].code, 'S2');
  assert.equal(t.view('S2').settings.unresolved, true);
  assert.equal(t.view('S2').settings.canApply, false);
  const before = settingsCalls(t);

  // Перезагрузка и сброс результатов позиции (каскад Hn) долг не снимают.
  t.reload();
  const state = t.dump();
  const r = state.rows.find((x) => x.id === 'a3');
  resetDeviceResults(r, 'S2');
  t.data.set(KEY, JSON.stringify(state));
  assert.equal(t.view('S2').settings.unresolved, true);
  await assert.rejects(t.call('applyDeviceSettings', { code: 'S2' }), {
    code: 'OUTCOME_UNRESOLVED',
  });
  assert.equal(settingsCalls(t), before, 'в УД ничего не ушло');

  // Штатная замена: «Заменить устройство», затем другой экземпляр — старый результат не переносится.
  await t.call('rejectPairedDevice', { code: 'S2' });
  await t.emit('S2');
  const fresh = t.row().bound.S2;
  assert.notEqual(fresh, old);
  assert.equal(t.view('S2').settings.unresolved, false);
  assert.equal(t.view('S2').settings.done, false, 'результат прежнего экземпляра не наследуется');
  assert.equal(positionDone(t.dump(), t.row(), 'S2'), false);
  await t.apply('S2');
  assert.equal(t.view('S2').settings.done, true);

  // Возврат прежнего экземпляра в ту же позицию: долг снова действует, повтор в УД не уходит.
  await t.call('rejectPairedDevice', { code: 'S2' });
  await t.deliver('S2', old, model);
  assert.equal(t.row().bound.S2, old);
  assert.equal(t.view('S2').settings.unresolved, true);
  assert.equal(t.view('S2').settings.done, false);
  const calls = settingsCalls(t);
  await assert.rejects(t.call('applyDeviceSettings', { code: 'S2' }), {
    code: 'OUTCOME_UNRESOLVED',
  });
  assert.equal(settingsCalls(t), calls);
  assert.equal(positionDone(t.dump(), t.row(), 'S2'), false);
  t.reload();
  assert.equal(t.view('S2').settings.unresolved, true);
  const g = finishGate(t.dump(), t.row(), 'w1', flow);
  assert.equal(g.gate.positionsComplete, false);
});

test('unknown: второй экземпляр тоже unknown — долг первого не перезаписан, возврат X заблокирован', async () => {
  const t = setup();
  await t.emit('S2');
  const x = t.row().bound.S2;
  const model = t.row().deviceBindings.S2.model;
  t.outcomes.push('unknown');
  await t.apply('S2');
  await t.call('rejectPairedDevice', { code: 'S2' });
  await t.emit('S2');
  const y = t.row().bound.S2;
  t.outcomes.push('unknown');
  await t.apply('S2');
  const debts = t.dump().deviceSettingsUnknown;
  assert.ok(debts[x] && debts[y], 'долги X и Y хранятся раздельно');
  await t.call('rejectPairedDevice', { code: 'S2' });
  await t.deliver('S2', x, model);
  t.reload();
  assert.equal(t.view('S2').settings.unresolved, true);
  assert.equal(t.view('S2').settings.canApply, false);
  const calls = settingsCalls(t);
  await assert.rejects(t.call('applyDeviceSettings', { code: 'S2' }), {
    code: 'OUTCOME_UNRESOLVED',
  });
  assert.equal(settingsCalls(t), calls);
  assert.equal(positionDone(t.dump(), t.row(), 'S2'), false);
});
