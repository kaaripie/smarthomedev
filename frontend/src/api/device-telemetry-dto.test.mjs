import { unpackStoredKitState } from './kit-lifecycle.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { devicePairingDemoState } from '../demo/device-pairing-demo.ts';
import { validateRegistry } from './http-application.ts';
import { createDemoApplicationApi } from '../demo/application-api.ts';

// Граница DTO реестра для рабочей телеметрии UC-07/UC-08 (долги unknown, сессии поиска,
// deviceOperation): только видимые квартиры выбранного объекта, без исходной квартиры,
// operationId и actorId; внешней стороне (dev/manager) — ничего. HTTP — fail closed.
const KEY = 'smarthome-sdds-registry-v1';

async function setup() {
  const data = new Map([[KEY, JSON.stringify(devicePairingDemoState(5))]]);
  const storage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  };
  const api = createDemoApplicationApi(storage);
  // Квартира другого объекта создаётся штатно (UC-02), туда «переезжает» прибор из a3 объекта o1.
  await api.switchDemoAccount({ actorId: 'engineer' });
  const { externalId, revision } = await api.suggestApartmentExternalId({ objectId: 'o2' });
  const { apartment } = await api.createApartment({
    objectId: 'o2',
    number: '901',
    floor: '9',
    section: '1',
    extra: '',
    externalId,
    expectedRevision: revision,
  });
  const state = unpackStoredKitState(JSON.parse(data.get(KEY)));
  const a3 = state.rows.find((row) => row.id === 'a3');
  const a6 = state.rows.find((row) => row.id === 'a6');
  const other = state.rows.find((row) => row.id === apartment.id);
  a3.bound = { ...(a3.bound || {}), S2: 'DEV-A3-S2' };
  a6.bound = { ...(a6.bound || {}), S2: 'DEV-A6-S2' };
  a6.deviceOperation = { id: 'op-a6', kind: 'settings', code: 'S2', status: 'unknown' };
  other.bound = { S2: 'DEV-MOVED' };
  // Устаревший формат (bd18d9e) в строке — служебный, клиенту не отдаётся.
  a3.deviceSettingsUnknown = {
    S2: { deviceId: 'DEV-A3-S2', operationId: 'op-legacy', actorId: 'w1' },
  };
  state.deviceSettingsUnknown = {
    'DEV-A6-S2': { rowId: 'a6', code: 'S2', operationId: 'op-a6', actorId: 'w1' },
    'DEV-MOVED': { rowId: 'a3', code: 'S1', operationId: 'op-secret-o1', actorId: 'w1' },
  };
  state.pairingSearches = {
    ...(state.pairingSearches || {}),
    o2: {
      id: 'ps-o2',
      obj: 'o2',
      rowId: other.id,
      head: 'H1',
      active: true,
      actorId: 'w9',
      headDeviceId: 'HD-9',
    },
  };
  data.set(KEY, JSON.stringify(state));
  return { api, other: other.id };
}

// Тело HTTP-ответа: демо-DTO без шаблонных снимков (их uiTokens — отдельный контракт UC-06).
const httpBody = (dto) => ({
  ...structuredClone(dto),
  rows: dto.rows.map((row) => ({ ...structuredClone(row), snapshot: undefined, tpl: null })),
});

const leaks = ['op-secret-o1', 'op-a6', 'op-legacy', 'w9', 'HD-9', 'actorId', 'operationId'];
function assertNoLeak(part) {
  const json = JSON.stringify(part);
  for (const word of leaks)
    assert.equal(json.includes(word), false, 'утечка ' + word + ': ' + json);
}

test('registry DTO: settings debts and searches only for visible rows of the selected object', async () => {
  const { api, other } = await setup();
  await api.switchDemoAccount({ actorId: 'engineer' });
  const o1 = await api.getRegistry({ objectId: 'o1' });
  assert.ok(o1.rows.every((row) => row.obj === 'o1'));
  assert.deepEqual(
    Object.keys(o1.pairingSearches).filter((obj) => obj !== 'o1'),
    [],
  );
  assert.equal(
    o1.settingsDebts[other],
    undefined,
    'долг квартиры другого объекта не попадает в o1',
  );
  assert.deepEqual(o1.settingsDebts.a3.S2, { status: 'unresolved', deviceId: 'DEV-A3-S2' });
  assert.ok(o1.rows.every((row) => row.deviceSettingsUnknown === undefined));
  assertNoLeak(o1.settingsDebts);
  assertNoLeak(o1.pairingSearches);
  assert.doesNotThrow(() => validateRegistry(httpBody(o1), { role: 'engineer' }));

  const o2 = await api.getRegistry({ objectId: 'o2' });
  assert.deepEqual(o2.settingsDebts, {
    [other]: { S2: { status: 'unresolved', deviceId: 'DEV-MOVED' } },
  });
  assert.equal(JSON.stringify(o2.settingsDebts).includes('a3'), false, 'нет исходной квартиры');
  assert.deepEqual(Object.keys(o2.pairingSearches), ['o2']);
  assertNoLeak(o2.settingsDebts);
  assertNoLeak(o2.pairingSearches);
});

test('registry DTO: external side (manager) gets no assembly telemetry', async () => {
  const { api } = await setup();
  // Р-137: внешняя проекция – только у менеджера; Администратор читает полную.
  for (const actorId of ['manager']) {
    await api.switchDemoAccount({ actorId });
    const dto = await api.getRegistry({ objectId: 'o1' });
    assert.ok(dto.rows.length > 0 && dto.rows.every((row) => row.shipped));
    assert.deepEqual(dto.settingsDebts, {});
    assert.deepEqual(dto.pairingSearches, {});
    assert.ok(dto.rows.every((row) => row.deviceOperation === undefined));
    assert.ok(dto.rows.every((row) => row.deviceSettingsUnknown === undefined));
  }
});

test('HTTP registry: telemetry outside the boundary fails closed', async () => {
  const { api, other } = await setup();
  await api.switchDemoAccount({ actorId: 'engineer' });
  const base = await api.getRegistry({ objectId: 'o1' });
  const reject = (mutate, role = 'engineer') => {
    const body = httpBody(base);
    mutate(body);
    assert.throws(() => validateRegistry(body, { role }), { code: 'CONTRACT' });
  };
  reject((b) => (b.settingsDebts[other] = { S2: { status: 'unresolved', deviceId: 'DEV-MOVED' } }));
  reject((b) => (b.settingsDebts.a3.S2.rowId = 'a1'));
  reject((b) => (b.settingsDebts.a3.S2.operationId = 'op'));
  reject((b) => (b.settingsDebts.a3.S2.deviceId = 'DEV-OTHER'));
  reject((b) => (b.settingsDebts.a3.S2.status = 'applied'));
  reject((b) => (b.rows[0].deviceSettingsUnknown = {}));
  reject(
    (b) => (b.pairingSearches.o2 = { id: 'x', obj: 'o2', rowId: 'a3', head: 'H1', active: true }),
  );
  reject(
    (b) =>
      (b.pairingSearches.o1 = {
        id: 'x',
        obj: 'o1',
        rowId: 'a3',
        head: 'H1',
        active: true,
        actorId: 'w1',
      }),
  );
  // Внешняя сторона: любой долг/поиск/операция — контрактная ошибка.
  await api.switchDemoAccount({ actorId: 'manager' });
  const dev = await api.getRegistry({ objectId: 'o1' });
  const row = dev.rows[0];
  const devReject = (mutate) => {
    const body = httpBody(dev);
    mutate(body);
    assert.throws(() => validateRegistry(body, { role: 'manager' }), { code: 'CONTRACT' });
  };
  assert.doesNotThrow(() => validateRegistry(httpBody(dev), { role: 'manager' }));
  devReject((b) => (b.rows[0].deviceOperation = { id: 'op', status: 'unknown' }));
  devReject((b) => (b.settingsDebts = { [row.id]: {} }));
  devReject(
    (b) =>
      (b.pairingSearches = {
        o1: { id: 'x', obj: 'o1', rowId: row.id, head: 'H1', active: false },
      }),
  );
});
