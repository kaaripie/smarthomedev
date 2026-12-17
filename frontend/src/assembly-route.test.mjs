import test from 'node:test';
import assert from 'node:assert/strict';
import { assemblyStage, assemblyStages } from './assembly-route.ts';

test('route contains five stages and assignment does not start assembly', () => {
  assert.equal(assemblyStages.length, 5);
  assert.equal(assemblyStage({ worker: 'w1', started: false }), 'preparation');
  assert.equal(assemblyStage({ worker: 'w1' }), 'preparation');
});

test('explicit stage wins over the assembly start record', () => {
  for (const phase of ['heads', 'devices', 'tests', 'packing']) {
    assert.equal(assemblyStage({ started: true, phase, assemblyStart: {} }), phase);
  }
  assert.equal(assemblyStage({ started: true, assemblyStart: {} }), 'heads');
  assert.equal(assemblyStage({ started: true, phase: 'unknown', assemblyStart: {} }), null);
  assert.equal(assemblyStage({ started: true, phase: 'preparation' }), null);
});

test('legacy progress is not silently assigned a new stage', () => {
  assert.equal(assemblyStage({ started: true }), null);
  assert.equal(assemblyStage({ started: true, paused: true }), null);
  assert.equal(assemblyStage({ started: true, phase: 'heads', paused: true }), 'heads');
});

test('finished and separate work contexts do not get an ordinary assembly stage', () => {
  assert.equal(assemblyStage(null), null);
  for (const flag of ['sealed', 'shipped', 'resident', 'service', 'workCase']) {
    assert.equal(assemblyStage({ started: true, phase: 'heads', [flag]: true }), null);
  }
});

test('Р-130/Р-133: возвращённая в работу сборка идёт по обычным этапам на своей версии', () => {
  const base = { started: true, phase: 'devices', assemblyStart: {}, version: 1 };
  assert.equal(assemblyStage(base), 'devices');
  assert.equal(assemblyStage({ ...base, phase: 'packing' }), 'packing');
});
