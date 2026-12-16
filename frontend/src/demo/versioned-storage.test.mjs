import test from 'node:test';
import assert from 'node:assert/strict';
import { initialRegistryState } from './initial-state.ts';
import { demoSeedVersion } from './seed-version.ts';
import { versionedDemoStorage } from './versioned-storage.ts';
import { packKitState } from '../api/kit-lifecycle.ts';
import { createDemoApi } from '../api/demo.ts';

const key = 'smarthome-sdds-registry-v1';
test('старый сид, недопустимый статус или отсутствие исполнителя: сбросить только ключ демо и уведомить один раз', () => {
  const legacy = initialRegistryState();
  delete legacy.demoSeedVersion;
  for (const r of legacy.rows.filter((r) => r.started || r.resident || r.sealed)) delete r.worker;
  const broken = packKitState(initialRegistryState());
  delete broken.rows.find((r) => r.kitStatus === 'K14').worker;
  const badStatus = packKitState(initialRegistryState());
  badStatus.rows[0].kitStatus = 'unknown';
  for (const raw of [legacy, broken, badStatus].map((state) => JSON.stringify(state))) {
    const data = new Map([
      [key, raw],
      ['unrelated', 'intact'],
    ]);
    const notices = [];
    const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
    const guarded = versionedDemoStorage(storage, (...args) => notices.push(args));
    const restored = guarded.getItem(key);
    const state = JSON.parse(restored);
    assert.equal(state.demoSeedVersion, demoSeedVersion);
    assert.ok(state.rows.find((r) => r.kitStatus === 'K14').worker);
    assert.equal(guarded.getItem(key), restored);
    assert.equal(
      versionedDemoStorage(storage, (...args) => notices.push(args)).getItem(key),
      restored,
    );
    assert.deepEqual(notices, [['Демоданные устарели и сброшены', { view: 'negative' }]]);
    assert.equal(data.get('unrelated'), 'intact');
  }
});

test('короткий снимок работы, посторонняя некорректная запись и нераспознанный формат не разрешают автосброс', () => {
  const state = initialRegistryState();
  state.rows[0].changeWork = {
    id: 'w',
    kind: 'update',
    status: 'В работе',
    source: state.rows[0].snapshot,
  };
  for (const raw of [JSON.stringify(state), JSON.stringify({ ...state, templates: null }), '{']) {
    const store = versionedDemoStorage(
      { getItem: () => raw, setItem: () => assert.fail('Запись запрещена') },
      () => assert.fail('Ложное уведомление'),
    );
    assert.equal(store.getItem(key), raw);
  }
});

test('Р-129: сохранённая K4d не сбрасывает демо и читается как пауза K4', async () => {
  const state = packKitState(initialRegistryState());
  const row = state.rows.find((r) => r.kitStatus === 'K4');
  row.kitStatus = 'K4d';
  row.pauseStartedAt = '2026-03-02T08:00:00Z';
  const raw = JSON.stringify(state);
  const store = versionedDemoStorage(
    { getItem: () => raw, setItem: () => assert.fail('Запись запрещена') },
    () => assert.fail('Ложное уведомление'),
  );
  assert.equal(store.getItem(key), raw);
  const registry = await createDemoApi({ getItem: () => raw, setItem() {} }).getRegistry();
  const read = registry.rows.find((r) => r.id === row.id);
  assert.equal(read.kitStatus, 'K4');
  assert.equal(read.kitKey, 'pause');
  assert.equal(read.kitLabel, 'Приостановлен');
});
