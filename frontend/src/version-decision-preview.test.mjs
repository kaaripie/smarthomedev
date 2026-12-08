import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApi } from './api/demo.mjs';

async function setup() {
  const storage = {
    raw: null,
    writes: 0,
    getItem() {
      return this.raw;
    },
    setItem(_, value) {
      this.raw = value;
      this.writes++;
    },
  };
  const api = createDemoApi(storage);
  await api.resetDemo();
  const state = JSON.parse(storage.raw);
  const current = state.templates.find((item) => item.id === 't1');
  state.templates.push({ ...current, id: 't1-v3', version: 3 });
  state.rows[4] = {
    ...state.rows[4],
    tpl: current.id,
    version: current.version,
    snapshot: current,
  };
  storage.raw = JSON.stringify(state);
  const request = {
    role: 'engineer',
    rowId: 'a3',
    targetId: 't1-v3',
    choice: 'apply',
    expectedRevision: state.revision,
  };
  return { api, storage, request };
}

test('decision preview: reports all work kinds without writes or reserved IDs', async () => {
  for (const [rowId, kind, requiresRepack] of [
    ['a3', 'assembly', false],
    ['a5', 'rework', true],
    ['a6', 'service', false],
  ]) {
    const { api, storage, request } = await setup();
    const raw = storage.raw;
    const writes = storage.writes;
    const preview = await api.previewTemplateVersionDecision({ ...request, rowId });
    assert.equal(storage.raw, raw);
    assert.equal(storage.writes, writes);
    assert.equal(preview.revision, request.expectedRevision);
    assert.equal(preview.target.id, request.targetId);
    assert.equal(preview.changesConfiguration, false);
    assert.equal(preview.work.action, 'create');
    assert.equal(preview.work.kind, kind);
    assert.equal(preview.work.requiresRepack, requiresRepack);
    assert.equal(preview.work.requiresDeveloperConfirmation, kind === 'service');
    assert.equal(preview.work.id, undefined);
    assert.equal(preview.preservesExistingWork, false);
    await api.decideTemplateVersion({ ...request, rowId });
    const state = JSON.parse(storage.raw);
    const row = state.rows.find((item) => item.id === rowId);
    assert.equal(row.workCase.kind, preview.work.kind);
    assert.equal(row.workCase.status, preview.work.status);
    assert.equal(row.workCase.requiresRepack, preview.work.requiresRepack);
    assert.deepEqual(row.snapshot, preview.source);
    assert.equal(state.workSequence, 1);
  }
});

test('decision preview: keep needs a reason and returns isolated snapshots', async () => {
  const { api, storage, request } = await setup();
  const raw = storage.raw;
  await assert.rejects(api.previewTemplateVersionDecision({ ...request, choice: 'keep' }), {
    code: 'VALIDATION',
  });
  const keep = { ...request, choice: 'keep', reason: 'Согласованная комплектация' };
  const first = await api.previewTemplateVersionDecision(keep);
  first.source.name = 'tampered';
  first.target.version = 100;
  const second = await api.previewTemplateVersionDecision(keep);
  assert.notEqual(second.source.name, first.source.name);
  assert.equal(second.target.version, 3);
  assert.equal(second.work, null);
  assert.equal(storage.raw, raw);
});

test('decision preview: cannot bypass roles, target checks or legacy context checks', async () => {
  const { api, storage, request } = await setup();
  const raw = storage.raw;
  for (const [patch, code] of [
    [{ role: 'admin' }, 'FORBIDDEN'],
    [{ expectedRevision: 0 }, 'CONFLICT'],
    [{ targetId: 't1' }, 'CONFLICT'],
    [{ rowId: 'a9' }, 'UNSUPPORTED'],
  ]) {
    await assert.rejects(api.previewTemplateVersionDecision({ ...request, ...patch }), { code });
  }
  assert.equal(storage.raw, raw);
});

test('decision preview: confirmation rechecks revision and latest target', async () => {
  const { api, storage, request } = await setup();
  await api.previewTemplateVersionDecision(request);
  await api.resetDemo();
  const reset = storage.raw;
  await assert.rejects(api.decideTemplateVersion(request), { code: 'CONFLICT' });
  assert.equal(storage.raw, reset);
  const fresh = await setup();
  await fresh.api.previewTemplateVersionDecision(fresh.request);
  const state = JSON.parse(fresh.storage.raw);
  state.templates.push({ ...state.templates[0], id: 't1-v4', version: 4 });
  fresh.storage.raw = JSON.stringify(state);
  const raw = fresh.storage.raw;
  await assert.rejects(fresh.api.decideTemplateVersion(fresh.request), { code: 'CONFLICT' });
  assert.equal(fresh.storage.raw, raw);
});

test('decision preview: continuation preserves service without allocations', async () => {
  const { api, storage, request } = await setup();
  await api.decideTemplateVersion({ ...request, rowId: 'a6' });
  const state = JSON.parse(storage.raw);
  state.templates.push({ ...state.templates[0], id: 't1-v4', version: 4 });
  storage.raw = JSON.stringify(state);
  const raw = storage.raw;
  const next = { ...request, rowId: 'a6', targetId: 't1-v4', expectedRevision: state.revision };
  const preview = await api.previewTemplateVersionDecision(next);
  assert.equal(preview.work.action, 'continue');
  assert.equal(preview.work.kind, 'service');
  assert.equal(preview.preservesExistingWork, true);
  assert.equal(storage.raw, raw);
  await api.decideTemplateVersion(next);
  const saved = JSON.parse(storage.raw);
  assert.equal(saved.workSequence, state.workSequence);
  assert.deepEqual(saved.rows[5].workCase, state.rows[5].workCase);
  assert.equal(saved.rows[5].changeWork.nextTarget.template.id, 't1-v4');
});
