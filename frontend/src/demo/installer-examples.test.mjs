import test from 'node:test';
import assert from 'node:assert/strict';
import { freshCabinetState, initialRegistryState } from './initial-state.mjs';
import { deviceStageView } from '../api/device-checks.mjs';
import { migrateRegistryState } from '../api/registry-state.mjs';

test('новая учебная 201 содержит неполную наладку, а 301 хранит экземпляры готового комплекта', () => {
  const state = freshCabinetState();
  const row = state.rows.find((r) => r.number === '201');
  assert.equal(row.phase, 'heads');
  assert.equal(row.sealed === true, false);
  assert.equal(row.headIdentityChecks?.H1, undefined);
  assert.match(row.headBindings.H1.sn, /^LAB-201-/);
  assert.ok(row.deviceChecks['S1~1'].commands);
  assert.ok(!row.deviceChecks['S1~2']?.commands);
  assert.ok(!row.bound.S2);
  const complete = state.rows.find((r) => r.number === '301');
  assert.equal(complete.sealed, true);
  assert.ok(complete.readySnapshot);
  const { logical } = deviceStageView(state, complete);
  assert.ok(logical.length > 1 && logical.every((n) => n.done));
});

test('прежнее локальное состояние при чтении не обогащается новыми учебными фактами', () => {
  const stored = initialRegistryState(),
    row = stored.rows.find((r) => r.number === '201');
  const before = structuredClone(row);
  const loaded = migrateRegistryState(structuredClone(stored)).rows.find((r) => r.id === row.id);
  for (const key of [
    'bound',
    'assemblyStart',
    'phase',
    'deviceChecks',
    'headBindings',
    'deviceBindings',
  ])
    assert.deepEqual(loaded[key], before[key], key);
});
