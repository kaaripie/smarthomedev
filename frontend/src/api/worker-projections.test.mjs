import test from 'node:test';
import assert from 'node:assert/strict';
import { selfAssignmentReason } from './self-assignment.mjs';
import { assemblyStartReason, assemblyManifest } from './assembly-start.mjs';
import { headIdentityState, workSessionReason } from './work-session.mjs';
import { headStageState } from './head-stage.mjs';
import { headStageDemoState } from '../demo/head-stage-api.mjs';

function fixture() {
  const actorId = 'server-user-42';
  const snapshot = {
    id: 'server-template',
    obj: 'server-object',
    family: 'server-family',
    version: 1,
    name: 'Серверный шаблон',
    published: true,
    positions: [{ code: 'H1', type: 'head-hub', model: 'server-model' }],
  };
  const row = {
    id: 'server-apartment',
    obj: snapshot.obj,
    tpl: snapshot.id,
    version: 1,
    snapshot,
    worker: actorId,
  };
  const state = {
    apiMode: 'http',
    rows: [row],
    templates: [snapshot],
    workers: [{ id: actorId, name: 'Сотрудник' }],
  };
  return { state, row, actorId };
}

function bind(row) {
  row.started = true;
  row.phase = 'heads';
  row.bound = { H1: 'server-device' };
  row.headBindings = {
    H1: {
      status: 'confirmed',
      deviceId: 'server-device',
      sn: 'server-sn',
      model: 'server-model',
    },
  };
}

test('self-assignment uses server staff and keeps the legacy demo fallback', () => {
  const { state, row, actorId } = fixture();
  delete row.worker;
  assert.equal(selfAssignmentReason(row, state.templates, actorId, state.workers), '');
  assert.notEqual(selfAssignmentReason(row, state.templates, actorId), '');
  assert.notEqual(selfAssignmentReason(row, state.templates, 'unknown', state.workers), '');
});

test('preparation and work-session accept non-demo staff but reject unknown actors', () => {
  const { state, row, actorId } = fixture();
  assert.equal(assemblyStartReason(state, row, actorId), '');
  row.started = true;
  assert.equal(workSessionReason(state, row, actorId, 'pause'), '');
  assert.notEqual(workSessionReason(state, row, 'unknown', 'pause'), '');
});

test('head identity accepts a server actor and rejects a different assignee', () => {
  const { state, row, actorId } = fixture();
  bind(row);
  assert.equal(headIdentityState(state, row, actorId, 'H1').reason, '');
  assert.notEqual(headIdentityState(state, row, 'unknown', 'H1').reason, '');
});

test('server tokens cover manifest, identity, markings and check results without writes', () => {
  const { state, row, actorId } = fixture();
  bind(row);
  row.snapshot.headCheckPlan = {
    schema: 1,
    scope: 'server-v1',
    checks: [
      {
        id: 'check-1',
        code: 'H1',
        title: 'Проверка',
        instruction: 'Проверить',
        expected: 'Реакция',
      },
    ],
  };
  row.uiTokens = {
    manifest: 'opaque-manifest',
    heads: { H1: 'opaque-binding' },
    checks: { 'check-1': 'opaque-check' },
  };
  row.headIdentityChecks = { H1: { token: 'opaque-binding' } };
  row.headMarkings = { H1: { token: 'opaque-binding' } };
  row.headCheckResults = {
    'check-1': {
      contextToken: 'opaque-check',
      passed: true,
      observed: 'Реагирует',
      evidence: 'manual-physical-observation',
    },
  };
  const before = structuredClone(state);
  assert.equal(assemblyManifest(row, state.templates).token, 'opaque-manifest');
  assert.equal(headIdentityState(state, row, actorId, 'H1').verified, true);
  const view = headStageState(state, row, actorId);
  assert.equal(view.checks[0].token, 'opaque-check');
  assert.equal(view.ready, true);
  assert.deepEqual(state, before);
});

test('legacy demo retains its plan and JSON identity tokens', () => {
  const state = headStageDemoState(0);
  const row = state.rows.find((item) => item.id === 'a3');
  const identity = headIdentityState(state, row, 'w1', 'H1');
  assert.equal(identity.reason, '');
  const expected = [row.tpl, row.version, 'H1', 'demo-head-201', 'DEMO-SN-201', 'speaker'];
  assert.equal(identity.token, JSON.stringify(expected));
  assert.equal(headStageState(state, row, 'w1').checks.length, 1);
  assert.equal(headStageState(state, row, 'w1').ready, false);
});

test('HTTP does not silently accept the teaching plan as a server plan', () => {
  const { state, row, actorId } = fixture();
  bind(row);
  row.snapshot.headCheckPlan = { schema: 1, scope: 'demo-v1', checks: [] };
  assert.notEqual(headStageState(state, row, actorId).reason, '');
});
