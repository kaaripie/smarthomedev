import { unpackStoredKitState } from './api/kit-lifecycle.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApi } from './api/demo.ts';
import { seedVersionEpisodes } from './templates/fixtures/version-episodes.ts';

// v8.12 commitChange: версия без вмешательства наладчика применяется «без работ», поэтому для
// сценариев с работами целевая версия добавляет устройство (configDiff «Физический состав»).
const extraWs = (t) => ({
  ...t,
  positions: [
    ...t.positions,
    { ...t.positions.find((p) => p.code === 'Ws1'), code: 'Ws9', positionId: t.id + ':Ws9' },
  ],
});

async function setup(episodes = true) {
  const storage = {
    raw: null,
    writes: 0,
    fail: false,
    getItem() {
      return this.raw;
    },
    setItem(_, value) {
      if (this.fail) throw new Error('quota');
      this.raw = value;
      this.writes++;
    },
  };
  const api = createDemoApi(storage);
  await api.resetDemo();
  const state = unpackStoredKitState(JSON.parse(storage.raw));
  const current = state.templates.find((item) => item.id === 't1');
  state.templates.push({ ...extraWs(current), id: 't1-v3', version: 3 });
  state.templates.push({ ...current, id: 't1-v4', version: 4, published: false });
  for (const id of ['a5', 'a10']) {
    Object.assign(
      state.rows.find((row) => row.id === id),
      {
        tpl: current.id,
        version: current.version,
        snapshot: current,
      },
    );
  }
  state.note = { preserve: true };
  if (episodes) seedVersionEpisodes(state);
  storage.raw = JSON.stringify(state);
  const request = {
    role: 'engineer',
    rowId: 'a3',
    targetId: 't1-v3',
    choice: 'apply',
    expectedRevision: state.revision,
  };
  return { api, storage, state, request };
}

test('decision API: keep needs reason and preserves snapshot without creating work', async () => {
  const { api, storage, request, state } = await setup();
  const raw = storage.raw;
  await assert.rejects(api.decideTemplateVersion({ ...request, choice: 'keep', reason: ' ' }), {
    code: 'VALIDATION',
  });
  assert.equal(storage.raw, raw);
  const result = await api.decideTemplateVersion({
    ...request,
    choice: 'keep',
    reason: '  Согласовано с заказчиком  ',
  });
  assert.equal(result.templateState.key, 'keep');
  const saved = unpackStoredKitState(JSON.parse(storage.raw));
  const row = saved.rows[2];
  assert.deepEqual(row.snapshot, state.rows[2].snapshot);
  assert.equal(row.changeWork, undefined);
  assert.equal(row.workCase, undefined);
  assert.equal(row.versionDecisions[0].reason, 'Согласовано с заказчиком');
});

test('decision API: creates work and required context in exactly one write', async () => {
  for (const [rowId, kind] of [
    ['a3', 'assembly'],
    // Р-130/Р-123: К5, возвращённый в работу, – обычная начатая сборка.
    ['a10', 'assembly'],
    ['a6', 'service'],
  ]) {
    const { api, storage, request, state } = await setup();
    if (rowId === 'a10') {
      const returned = unpackStoredKitState(JSON.parse(storage.raw));
      Object.assign(
        returned.rows.find((row) => row.id === 'a10'),
        {
          kitStatus: 'K3',
          sealed: false,
          started: true,
          paused: false,
          phase: 'packing',
        },
      );
      storage.raw = JSON.stringify(returned);
      state.rows = returned.rows;
    }
    const writes = storage.writes;
    const before = state.rows.find((row) => row.id === rowId);
    const result = await api.decideTemplateVersion({ ...request, rowId });
    assert.equal(storage.writes, writes + 1);
    const saved = unpackStoredKitState(JSON.parse(storage.raw));
    const row = saved.rows.find((item) => item.id === rowId);
    assert.equal(saved.revision, request.expectedRevision + 1);
    assert.deepEqual(saved.note, state.note);
    assert.equal(row.workCase.kind, kind);
    assert.notEqual(row.workCase.requiresRepack, true);
    assert.equal(row.workCase.workId, row.changeWork.id);
    assert.equal(row.workCase.rowId, rowId);
    assert.equal(row.workCase.obj, row.obj);
    assert.equal(row.changeWork.target.id, request.targetId);
    assert.deepEqual(row.changeWork.source, before.snapshot);
    assert.deepEqual(row.snapshot, before.snapshot);
    assert.equal(row.tpl, before.tpl);
    assert.equal(row.version, before.version);
    assert.equal(Boolean(row.sealed), Boolean(before.sealed));
    assert.equal(row.shipped, before.shipped);
    assert.equal(result.templateState.blocksFinalization, true);
    if (kind === 'service') {
      assert.equal(row.service, true);
      // Р-131: решение внутри начатого сервиса.
      assert.equal(row.workCase.status, 'В работе');
    } else {
      assert.equal(row.workCase.status, 'Ожидает начала');
    }
    if (kind === 'service') assert.equal(saved.services.length, state.services.length);
    const loaded = await createDemoApi(storage).getRegistry();
    assert.equal(loaded.rows.find((item) => item.id === rowId).templateState.key, 'update');
  }
});

test('decision API: retry and stale target cannot create duplicate work', async () => {
  const { api, storage, request } = await setup();
  await api.decideTemplateVersion(request);
  const raw = storage.raw;
  await assert.rejects(api.decideTemplateVersion(request), { code: 'CONFLICT' });
  await assert.rejects(api.decideTemplateVersion({ ...request, expectedRevision: 2 }), {
    code: 'CONFLICT',
  });
  assert.equal(storage.raw, raw);
});

test('decision API: later release replaces the planned work and relinks its service', async () => {
  const { api, storage, request } = await setup();
  await api.decideTemplateVersion({ ...request, rowId: 'a6' });
  const state = unpackStoredKitState(JSON.parse(storage.raw));
  const original = structuredClone(state.rows[5]);
  const v4 = state.templates.find((item) => item.id === 't1-v4');
  Object.assign(v4, extraWs(v4), { published: true });
  state.revision++;
  storage.raw = JSON.stringify(state);
  await api.decideTemplateVersion({
    ...request,
    rowId: 'a6',
    targetId: 't1-v4',
    expectedRevision: state.revision,
  });
  const next = unpackStoredKitState(JSON.parse(storage.raw));
  const row = next.rows[5];
  assert.equal(next.workSequence, state.workSequence + 1);
  assert.notEqual(row.changeWork.id, original.changeWork.id);
  assert.equal(row.changeWork.target.id, 't1-v4');
  assert.equal(row.changeWork.status, 'Назначена');
  assert.equal(row.changeHistory.at(-1).supersededBy, 't1-v4');
  assert.equal(row.workCase.serviceId, original.workCase.serviceId);
  assert.equal(row.workCase.workId, row.changeWork.id);
  assert.equal(
    next.services.find((x) => x.id === row.workCase.serviceId).workId,
    row.changeWork.id,
  );
  assert.deepEqual(row.snapshot, original.snapshot);
});

test('decision API: later release queues continuation for a started work', async () => {
  const { api, storage, request } = await setup();
  await api.decideTemplateVersion({ ...request, rowId: 'a3' });
  const state = unpackStoredKitState(JSON.parse(storage.raw));
  Object.assign(state.rows[2].changeWork, { status: 'Работы начаты', physicalStarted: true });
  const original = structuredClone(state.rows[2]);
  state.templates.find((item) => item.id === 't1-v4').published = true;
  state.revision++;
  storage.raw = JSON.stringify(state);
  const preview = await api.previewTemplateVersionDecision({
    ...request,
    targetId: 't1-v4',
    expectedRevision: state.revision,
  });
  assert.equal(preview.work.action, 'continue');
  assert.equal(preview.work.workStatus, 'Работы начаты');
  assert.equal(preview.work.continuation, 4);
  assert.equal(preview.preservesExistingWork, true);
  await api.decideTemplateVersion({
    ...request,
    targetId: 't1-v4',
    expectedRevision: state.revision,
  });
  const next = unpackStoredKitState(JSON.parse(storage.raw));
  assert.equal(next.workSequence, state.workSequence);
  assert.equal(next.rows[2].changeWork.id, original.changeWork.id);
  assert.equal(next.rows[2].changeWork.target.id, 't1-v3');
  assert.equal(next.rows[2].changeWork.nextTarget.template.id, 't1-v4');
  assert.deepEqual(next.rows[2].workCase, original.workCase);
  assert.deepEqual(next.rows[2].snapshot, original.snapshot);
});

test('decision API: invalid roles, targets, resident and choice never write', async () => {
  const { api, storage, request } = await setup();
  const raw = storage.raw;
  for (const role of ['rp', 'admin', 'tech', 'unknown']) {
    await assert.rejects(api.decideTemplateVersion({ ...request, role }), { code: 'FORBIDDEN' });
  }
  for (const patch of [
    { targetId: 't1' },
    { targetId: 't1-v4' },
    { rowId: 'a7' },
    { expectedRevision: 0 },
  ]) {
    await assert.rejects(api.decideTemplateVersion({ ...request, ...patch }), { code: 'CONFLICT' });
  }
  await assert.rejects(api.decideTemplateVersion({ ...request, choice: 'bad' }), {
    code: 'VALIDATION',
  });
  assert.equal(storage.raw, raw);
});

test('decision API: доработка из старого сохранения – начатая сборка на «Упаковке» (Р-130)', async () => {
  const { api, storage, request } = await setup();
  const legacy = JSON.parse(storage.raw);
  const a10 = legacy.rows.find((row) => row.id === 'a10');
  a10.kitStatus = 'K7';
  storage.raw = JSON.stringify(legacy);
  const result = await api.decideTemplateVersion({ ...request, rowId: 'a10' });
  assert.equal(result.templateState.key, 'update');
  const row = unpackStoredKitState(JSON.parse(storage.raw)).rows.find((item) => item.id === 'a10');
  assert.equal(row.kitStatus, 'K3');
  assert.equal(row.phase, 'packing');
  assert.equal(row.workCase.kind, 'assembly');
});

test('К5/К9: preview, apply и keep не открывают эпизод и ничего не сохраняют', async () => {
  const { api, storage, request } = await setup(false);
  const raw = storage.raw;
  for (const rowId of ['a5', 'a6']) {
    for (const choice of ['apply', 'keep']) {
      for (const command of ['previewTemplateVersionDecision', 'decideTemplateVersion'])
        await assert.rejects(api[command]({ ...request, rowId, choice, reason: 'Согласовано' }), {
          code: 'CONFLICT',
        });
    }
  }
  assert.equal(storage.raw, raw);
});

test('decision API: storage failure cannot persist only the decision', async () => {
  const { api, storage, request } = await setup();
  const raw = storage.raw;
  storage.fail = true;
  await assert.rejects(api.decideTemplateVersion(request), { code: 'STORAGE' });
  assert.equal(storage.raw, raw);
  assert.equal((await api.getRegistry()).rows[2].templateState.key, 'decision');
});

test('decision API: damaged context and exhausted revision fail without writes', async () => {
  const { api, storage, request } = await setup();
  await api.decideTemplateVersion(request);
  const state = unpackStoredKitState(JSON.parse(storage.raw));
  state.templates.find((item) => item.id === 't1-v4').published = true;
  state.rows[2].workCase.workId = 'another-work';
  storage.raw = JSON.stringify(state);
  const raw = storage.raw;
  await assert.rejects(
    api.decideTemplateVersion({ ...request, targetId: 't1-v4', expectedRevision: 2 }),
    { code: 'UNSUPPORTED' },
  );
  assert.equal(storage.raw, raw);
  state.revision = Number.MAX_SAFE_INTEGER;
  storage.raw = JSON.stringify(state);
  await assert.rejects(
    api.decideTemplateVersion({ ...request, expectedRevision: state.revision }),
    { code: 'VALIDATION' },
  );
  assert.equal(unpackStoredKitState(JSON.parse(storage.raw)).revision, state.revision);
});
