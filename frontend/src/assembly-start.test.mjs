import { unpackStoredKitState } from './api/kit-lifecycle.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApi } from './api/demo.ts';
import { createDemoApplicationApi } from './demo/application-api.ts';
import { freshCabinetState, initialRegistryState } from './demo/initial-state.ts';
import { assemblyManifest, preparationChecks } from './api/assembly-start.ts';

function fixture() {
  const state = initialRegistryState();
  Object.assign(
    state.rows.find((row) => row.id === 'a3'),
    { paused: true, kitStatus: 'K4' },
  );
  const row = state.rows.find((item) => item.id === 'a2');
  row.snapshot.positions = [
    { code: 'H1', type: 'head-hub', model: 'hub' },
    { code: 'S1', type: 'S', model: 'SBDV-00200-white', channels: [{ index: 1 }, { index: 2 }] },
  ];
  return state;
}
function setup(state = fixture()) {
  const store = {
    value: JSON.stringify(state),
    fail: false,
    getItem() {
      return this.value;
    },
    setItem(key, value) {
      if (this.fail) throw new Error('Unavailable');
      this.value = value;
    },
  };
  const row = state.rows.find((item) => item.id === 'a2');
  const request = {
    role: 'tech',
    actorId: 'w1',
    rowId: 'a2',
    expectedRevision: state.revision,
    token: assemblyManifest(row, state.templates).token,
    confirmations: Object.fromEntries(preparationChecks.map(({ key }) => [key, true])),
  };
  return { api: createDemoApi(store), store, request };
}

test('preparation counts physical positions, not channels; missing data is not zero', () => {
  const state = fixture();
  const row = state.rows.find((item) => item.id === 'a2');
  assert.equal(assemblyManifest(row, state.templates).total, 2);
  row.snapshot.positions.push({ code: 'S2', type: 'S', model: 'SBDV-00200-white' });
  const grouped = assemblyManifest(row, state.templates);
  assert.equal(grouped.total, 3);
  assert.equal(grouped.items.find((item) => item.type === 'S').quantity, 2);
  row.snapshot.positions.push({ ...row.snapshot.positions[0] });
  assert.equal(assemblyManifest(row, state.templates).total, null);
  delete row.snapshot.positions;
  assert.equal(assemblyManifest(row, state.templates).total, null);
});

test('start records preparation and author without changing the actual template', async () => {
  const state = fixture();
  const before = structuredClone(state.rows.find((row) => row.id === 'a2'));
  const { api, store, request } = setup(state);
  await api.startAssembly(request);
  const after = unpackStoredKitState(JSON.parse(store.value));
  const row = after.rows.find((item) => item.id === 'a2');
  assert.equal(row.started, true);
  assert.equal(row.paused, false);
  assert.equal(row.tpl, before.tpl);
  assert.equal(row.version, before.version);
  assert.equal(row.worker, before.worker);
  assert.deepEqual(row.snapshot, before.snapshot);
  assert.equal(row.assemblyStart.actorId, 'w1');
  assert.equal(row.assemblyStart.total, 2);
  assert.deepEqual(row.assemblyStart.confirmations, request.confirmations);
  assert.equal(after.revision, state.revision + 1);
  assert.deepEqual(
    after.rows.filter((item) => item.id !== 'a2'),
    state.rows.filter((item) => item.id !== 'a2'),
  );
});

test('admin, engineer and RP cannot start ordinary assembly; another technician cannot either', async () => {
  const { api, store, request } = setup();
  const before = store.value;
  for (const role of ['admin', 'rp', 'engineer']) {
    await assert.rejects(api.startAssembly({ ...request, role }), { code: 'FORBIDDEN' });
  }
  await assert.rejects(api.startAssembly({ ...request, actorId: 'w2' }), { code: 'BLOCKED' });
  assert.equal(store.value, before);
});

test('all fresh seed rows that are in work, paused or ready have an owner and history', () => {
  for (const state of [initialRegistryState(), freshCabinetState()])
    for (const row of state.rows) {
      if (!(row.started || row.paused || row.sealed || row.shipped || row.resident)) continue;
      assert.ok(['w1', 'w2'].includes(row.worker), row.number);
      assert.ok(
        row.assignmentHistory.some((e) => e.workerId === row.worker),
        row.number,
      );
      if (row.sealed)
        assert.ok(
          row.assignmentHistory.some(
            (e) => e.action === 'assembled' && e.workerName && e.workerId === row.worker,
          ),
          row.number,
        );
    }
});

test('atomic start on a free apartment: self, project lead and administrator', async () => {
  for (const [role, actorId] of [
    ['tech', 'w1'],
    ['rp', 'rp'],
    ['admin', 'admin'],
  ]) {
    const state = fixture();
    delete state.rows.find((r) => r.id === 'a2').worker;
    const { api, store, request } = setup(state);
    const before = store.value;
    for (const assigned of ['', 'unknown']) {
      await assert.rejects(api.startAssembly({ ...request, role, actorId, assigneeId: assigned }), {
        code: role === 'tech' && assigned ? 'FORBIDDEN' : 'INSTALLER_REQUIRED',
      });
      assert.equal(store.value, before);
    }
    await api.startAssembly({ ...request, role, actorId, assigneeId: 'w1' });
    const data = unpackStoredKitState(JSON.parse(store.value)),
      row = data.rows.find((r) => r.id === 'a2');
    assert.equal(data.revision, state.revision + 1);
    assert.equal(row.worker, 'w1');
    assert.equal(row.started, true);
    assert.equal(row.assignmentHistory.at(-1).actorId, actorId);
    assert.equal(row.assignmentHistory.at(-1).workerId, 'w1');
  }
});

test('смена наладчика К5 не снимает назначение и не переписывает факты сборки', async () => {
  const { api, store } = setup(),
    before = store.value;
  const req = { role: 'rp', actorId: 'rp', kind: 'worker', expectedRevision: 0 };
  await assert.rejects(api.assign({ ...req, ids: ['a4'], targetId: '' }), {
    code: 'INSTALLER_REQUIRED',
  });
  const release = await api.assign({ ...req, kind: 'release-worker', ids: ['a5'] });
  assert.deepEqual(release.changedIds, []);
  assert.equal(release.skipped[0].reason, 'После начала работы наладчика можно только сменить');
  assert.equal(store.value, before);
  const old = unpackStoredKitState(JSON.parse(before)).rows.find(
    (r) => r.id === 'a9',
  ).assignmentHistory;
  const ready = (await api.getRegistry()).rows.find((r) => r.id === 'a5');
  await api.assign({ ...req, ids: ['a5'], targetId: 'w2' });
  const changed = (await api.getRegistry()).rows.find((r) => r.id === 'a5');
  assert.equal(changed.kitStatus, 'K5');
  assert.equal(changed.worker, 'w2');
  assert.equal(changed.workerLabel, ready.workerLabel);
  assert.deepEqual(changed.readySnapshot, ready.readySnapshot);
  const assembled = (await api.getRegistry()).rows.find((r) => r.id === 'a9').workerLabel;
  assert.equal(assembled, 'Наладчик 1');
  // Сервис 501 на паузе (Р-131): смена исполнителя не переписывает того, кто собрал комплект.
  await api.assign({ ...req, expectedRevision: 1, ids: ['a9'], targetId: 'w2' });
  const row = (await api.getRegistry()).rows.find((r) => r.id === 'a9');
  assert.equal(row.workerLabel, assembled);
  assert.equal(row.serviceWorkerId, 'w2');
  assert.deepEqual(row.assignmentHistory, old);
});

test('delegated start is scoped to the signed-in project lead or administrator', async () => {
  for (const actorId of ['engineer', 'rp', 'admin']) {
    const state = fixture();
    delete state.rows.find((r) => r.id === 'a2').worker;
    const { store, request } = setup(state),
      app = createDemoApplicationApi(store);
    await app.switchDemoAccount({ actorId });
    const command = { ...request, objectId: 'o1', assigneeId: 'w1' };
    delete command.role;
    delete command.actorId;
    const before = store.value;
    if (actorId === 'engineer') {
      await assert.rejects(app.startAssembly(command), { code: 'FORBIDDEN' });
      assert.equal(store.value, before);
    } else {
      await assert.rejects(app.startAssembly({ ...command, assigneeId: 'unknown' }), {
        code: 'INSTALLER_REQUIRED',
      });
      assert.equal(store.value, before);
      await app.startAssembly(command);
      const row = unpackStoredKitState(JSON.parse(store.value)).rows.find((r) => r.id === 'a2');
      assert.equal(row.worker, 'w1');
      assert.equal(row.assemblyStart.actorId, actorId);
    }
  }
});

test('all preparation confirmations must be literal true', async () => {
  for (const { key } of preparationChecks) {
    const { api, store, request } = setup();
    const before = store.value;
    request.confirmations[key] = 'true';
    await assert.rejects(api.startAssembly(request), { code: 'VALIDATION' });
    assert.equal(store.value, before);
  }
});

test('stage, unsafe operation and missing manifest block assembly', async () => {
  for (let patch of [
    { shipped: true },
    { resident: true },
    { sealed: true },
    { started: true },
    { paused: true },
    { checkInProgress: 'test-check' },
    { service: true },
    { workCase: { id: 'legacy', kind: 'service' } },
    // Нет состава: снимок без позиций (штатный сид шаблона содержательный, поэтому снимок
    // не удаляется — без него configuration() берёт опубликованную версию с составом).
    (row) => ({ snapshot: { ...row.snapshot, positions: [] } }),
  ]) {
    const state = fixture();
    if (typeof patch === 'function') patch = patch(state.rows.find((row) => row.id === 'a2'));
    Object.assign(
      state.rows.find((row) => row.id === 'a2'),
      patch,
    );
    const { api, store, request } = setup(state);
    const before = store.value;
    await assert.rejects(api.startAssembly(request), { code: 'BLOCKED' });
    assert.equal(store.value, before);
  }
});

test('Р-133: a newer published version leaves the assigned snapshot available for assembly', async () => {
  const state = fixture();
  const current = state.templates.find((item) => item.id === 't1');
  state.templates.push({ ...current, id: 't1-start-v3', version: 3 });
  const { api, request } = setup(state);
  await api.startAssembly(request);
});

test('активная сборка, начатый сервис и незавершённая операция блокируют вторую квартиру (Р-19)', async () => {
  for (const patch of [{ paused: false }, { paused: true, checkInProgress: 'test-check' }]) {
    const state = fixture();
    Object.assign(
      state.rows.find((row) => row.id === 'a3'),
      patch,
    );
    const { api, store, request } = setup(state);
    const before = store.value;
    await assert.rejects(api.startAssembly(request), { code: 'BLOCKED' });
    assert.equal(store.value, before);
  }
  // Р-19: сервис в работе – активная квартира наладчика; приостановленный – нет.
  for (const paused of [false, true]) {
    const state = fixture();
    Object.assign(
      state.rows.find((row) => row.id === 'a3'),
      {
        paused,
        shipped: true,
        workCase: { kind: 'service', workerId: 'w1', status: 'В работе' },
      },
    );
    const { api, store, request } = setup(state);
    if (paused) {
      await api.startAssembly(request);
      continue;
    }
    const before = store.value;
    await assert.rejects(api.startAssembly(request), {
      code: 'BLOCKED',
      message: 'Сначала завершите или приостановите квартиру 201',
    });
    assert.equal(store.value, before);
  }
});

test('stale revision, changed manifest and repeat start do not overwrite state', async () => {
  const { api, store, request } = setup();
  const before = store.value;
  await assert.rejects(api.startAssembly({ ...request, expectedRevision: 9 }), {
    code: 'CONFLICT',
  });
  await assert.rejects(api.startAssembly({ ...request, token: 'stale' }), { code: 'CONFLICT' });
  assert.equal(store.value, before);
  const results = await Promise.allSettled([
    api.startAssembly(request),
    api.startAssembly(request),
  ]);
  assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1);
  assert.equal(results.filter((item) => item.status === 'rejected').length, 1);
  const saved = store.value;
  await assert.rejects(api.startAssembly({ ...request, expectedRevision: 1 }), { code: 'BLOCKED' });
  assert.equal(store.value, saved);
});

test('storage failure preserves the unstarted apartment', async () => {
  const { api, store, request } = setup();
  const before = store.value;
  store.fail = true;
  await assert.rejects(api.startAssembly(request), { code: 'STORAGE' });
  assert.equal(store.value, before);
});
