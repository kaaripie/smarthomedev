import test from 'node:test';
import assert from 'node:assert/strict';
import { serviceAccount } from '../api/head-binding.mjs';
import {
  createDemoDevicePairingApi,
  createDemoPairingGateway,
  createDevicePairingApi,
  devicePairingDemoState,
} from './device-pairing-demo.mjs';
import { DEMO_ACCOUNTS } from './head-binding-demo.mjs';

const memory = (state) => {
  const data = new Map([['smarthome-sdds-registry-v1', JSON.stringify(state)]]);
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
};

test('бизнес-API этапа «Устройства»: без адаптера УД — ошибка конфигурации, демо не подставляется', () => {
  assert.throws(
    () => createDevicePairingApi(memory(devicePairingDemoState(1))),
    (e) => e.code === 'CONFIG',
  );
  const partial = { ...createDemoPairingGateway(), sendCommand: undefined };
  assert.throws(
    () => createDevicePairingApi(memory(devicePairingDemoState(1)), partial),
    (e) => e.code === 'CONFIG' && /sendCommand/.test(e.message),
  );
});

test('бизнес-API не содержит demo*-операций, учебного комплекта и settle; демо-композиция — содержит', () => {
  const gateway = createDemoPairingGateway();
  const api = createDevicePairingApi(memory(devicePairingDemoState(1)), gateway);
  for (const name of Object.keys(api)) assert.ok(!name.startsWith('demo'), name);
  assert.equal(api.loadPairingDemo, undefined);
  assert.equal(api.settleDeviceOperations, undefined);
  const demo = createDemoDevicePairingApi(memory(devicePairingDemoState(1)));
  for (const name of [
    'demoEmitPairingDevice',
    'demoDeliverPairingEvent',
    'demoAddExtraDevice',
    'demoDeviceEvent',
    'loadPairingDemo',
    'settleDeviceOperations',
    'applyDeviceSettings',
  ])
    assert.equal(typeof demo[name], 'function', name);
});

test('сервисный аккаунт Hn: без справочника окружения не зарегистрирован; учебные — только из demo', () => {
  const state = { headServiceAccounts: {} };
  assert.deepEqual(serviceAccount(state, 'w2'), { registered: false, home: null });
  assert.equal(serviceAccount(state, 'w2', DEMO_ACCOUNTS).registered, true);
});
