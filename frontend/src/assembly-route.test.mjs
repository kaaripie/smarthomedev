import test from 'node:test';
import assert from 'node:assert/strict';
import { assemblyStage, assemblyStages } from './assembly-route.mjs';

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
  for (const flag of [
    'sealed',
    'shipped',
    'resident',
    'service',
    'rework',
    'workCase',
    'changeWork',
  ]) {
    assert.equal(assemblyStage({ started: true, phase: 'heads', [flag]: true }), null);
  }
});
