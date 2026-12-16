import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApi } from './api/demo.ts';
import { projectKitFlags } from './api/kit-lifecycle.ts';
import { seed } from './domain.ts';
import { filterRegistryRows, templateStateOf } from './registry-view.ts';
function memory() {
  let raw = null;
  return {
    getItem: () => raw,
    setItem: (_, value) => {
      raw = value;
    },
  };
}
const request = { role: 'engineer', kind: 'template', ids: ['a1', 'a2', 'a3', 'missing', 'a1'] };
test('staff may assign before the template, clear only unstarted assignments, and keep the worker on template removal', async () => {
  const api = createDemoApi(memory());
  const assign = async (kind, ids, targetId, role = 'engineer') => {
    const preview = await api.previewAssignment({ kind, ids, role });
    return api.assign({ kind, ids, targetId, role, expectedRevision: preview.revision });
  };
  assert.deepEqual((await assign('worker', ['a1'], 'w2', 'rp')).changedIds, ['a1']);
  assert.deepEqual((await assign('worker', ['a2'], 'w1')).changedIds, ['a2']);
  assert.deepEqual((await assign('clear-template', ['a2', 'a3'])).changedIds, ['a2']);
  let row = (await api.getRegistry()).rows.find((r) => r.id === 'a2');
  assert.equal(row.kitStatus, 'K1');
  assert.equal(row.worker, 'w1');
  assert.deepEqual((await assign('release-worker', ['a1', 'a2', 'a3'], null, 'admin')).changedIds, [
    'a1',
    'a2',
  ]);
  row = (await api.getRegistry()).rows.find((r) => r.id === 'a2');
  assert.equal(row.worker, null);
  assert.equal(row.assignmentHistory.at(-1).previousWorkerId, 'w1');
  await assert.rejects(assign('release-worker', ['a3'], null, 'tech'), { code: 'FORBIDDEN' });
  assert.deepEqual((await assign('worker', ['a4'], 'w1')).changedIds, ['a4']);
  row = (await api.getRegistry()).rows.find((r) => r.id === 'a4');
  assert.equal(row.kitStatus, 'K4');
  assert.equal(row.assignmentHistory.at(-1).action, 'reassign');
});
test('demo API: copies, preview, partial result and persistence', async () => {
  const store = memory(),
    api = createDemoApi(store);
  const first = await api.getRegistry();
  first.rows[0].number = 'tampered';
  assert.equal((await api.getRegistry()).rows[0].number, '101');
  const preview = await api.previewAssignment(request);
  assert.equal(preview.items.length, 4);
  assert.equal(preview.items.filter((x) => x.eligible).length, 2);
  // К3: шаблон не меняется (Р-122)
  assert.equal(
    preview.items.find((x) => x.id === 'a3').reason,
    'Сборка уже начата: шаблон не меняется',
  );
  const result = await api.assign({
    ...request,
    targetId: 't2',
    expectedRevision: preview.revision,
  });
  assert.deepEqual(result.changedIds, ['a1', 'a2']);
  assert.equal(result.skipped.length, 2);
  assert.equal((await createDemoApi(store).getRegistry()).rows[0].tpl, 't2');
});
test('demo API: invalid role/target and stale preview never write', async () => {
  const api = createDemoApi(memory());
  await assert.rejects(api.previewAssignment({ ...request, role: 'rp' }), { code: 'FORBIDDEN' });
  await assert.rejects(api.assign({ ...request, expectedRevision: 0, targetId: 'bad' }), {
    code: 'VALIDATION',
  });
  await api.resetDemo();
  await assert.rejects(api.assign({ ...request, expectedRevision: 0, targetId: 't1' }), {
    code: 'CONFLICT',
  });
  assert.equal((await api.getRegistry()).rows[0].tpl, undefined);
});
test('demo API: failed storage does not report a successful mutation', async () => {
  const api = createDemoApi({
    getItem: () => null,
    setItem: () => {
      throw Error('quota');
    },
  });
  await assert.rejects(api.assign({ ...request, expectedRevision: 0, targetId: 't1' }), {
    code: 'STORAGE',
  });
});
test('demo API: migrates old data and requires explicit reset for corruption', async () => {
  const store = memory(),
    api = createDemoApi(store);
  const legacyRows = structuredClone(seed);
  legacyRows[0].number = '101-legacy';
  store.setItem(
    '',
    JSON.stringify({
      schema: 1,
      rows: legacyRows,
    }),
  );
  assert.equal((await api.getRegistry()).revision, 0);
  assert.equal((await api.getRegistry()).rows[0].number, '101-legacy');
  store.setItem('', '{broken');
  await assert.rejects(api.getRegistry(), { code: 'CORRUPT' });
  await api.resetDemo();
  assert.equal((await api.getRegistry()).rows.length, 12);
});

async function versionStore() {
  const store = memory();
  await createDemoApi(store).resetDemo();
  const state = JSON.parse(store.getItem());
  return { store, state, persist: () => store.setItem('', JSON.stringify(state)) };
}

test('legacy read is lossless; successful assignment persists the single kit status', async () => {
  const store = memory();
  const legacy = { schema: 1, revision: 12, note: { source: 'user' }, rows: structuredClone(seed) };
  legacy.rows[1].number = '00102';
  legacy.rows[1].worker = 'w2';
  legacy.rows[1].extra = 'Не терять';
  const raw = JSON.stringify(legacy);
  store.setItem('', raw);
  const api = createDemoApi(store);
  const registry = await api.getRegistry();
  assert.equal(store.getItem(), raw);
  assert.equal(registry.rows[1].number, '00102');
  assert.equal(registry.rows[1].worker, 'w2');
  assert.equal(registry.rows[1].templateState.key, 'applied');
  await api.assign({
    role: 'rp',
    kind: 'worker',
    ids: ['a2'],
    targetId: 'w1',
    expectedRevision: 12,
  });
  const saved = JSON.parse(store.getItem());
  assert.equal(saved.schema, 3);
  assert.equal(saved.revision, 13);
  assert.deepEqual(saved.note, legacy.note);
  assert.equal(saved.rows[1].extra, 'Не терять');
  assert.equal(saved.rows[1].snapshot.version, legacy.rows[1].version);
  for (const row of legacy.rows) {
    const stored = saved.rows.find((item) => item.id === row.id);
    const next = projectKitFlags(stored);
    for (const [key, value] of Object.entries(row)) {
      if (row.id !== 'a2' || key !== 'worker') assert.deepEqual(next[key], value);
    }
  }
});

test('schema 2: API projects all six states and view consumes that projection', async () => {
  const { store, state, persist } = await versionStore();
  const current = state.templates.find((item) => item.id === 't1');
  const other = state.templates.find((item) => item.id === 't2');
  const latest = { ...current, id: 't1-v3', version: 3 };
  state.templates.push(latest);
  for (const index of [2, 3, 4, 5]) {
    Object.assign(state.rows[index], { tpl: current.id, version: 2, snapshot: current });
  }
  Object.assign(state.rows[1], { tpl: other.id, version: other.version, snapshot: other });
  state.rows[3].changeWork = {
    id: 'job1',
    kind: 'update',
    status: 'Назначена',
    source: current,
    target: latest,
  };
  state.rows[4].versionDecisions = [
    { family: current.family, version: 3, choice: 'keep', reason: 'Согласованная комплектация' },
  ];
  persist();
  const raw = store.getItem();
  const registry = await createDemoApi(store).getRegistry();
  // Состояния «Назначена замена шаблона» нет: разукомплектование убрано (Р-122).
  const keys = ['none', 'applied', 'decision', 'update', 'keep', 'frozen'];
  const rows = [0, 1, 2, 3, 4, 6].map((index) => registry.rows[index]);
  assert.deepEqual(
    rows.map((row) => row.templateState.key),
    keys,
  );
  for (let index = 0; index < keys.length; index++) {
    const row = rows[index];
    assert.equal(templateStateOf(row).key, keys[index]);
  }
  assert.equal(filterRegistryRows([registry.rows[3]], { status: 'attention' }).length, 1);
  assert.equal(store.getItem(), raw);
  registry.rows[3].templateState.key = 'fake';
  assert.equal((await createDemoApi(store).getRegistry()).rows[3].templateState.key, 'update');
});

test('schema 2: new assignment updates snapshot and kit projection', async () => {
  const { store, state, persist } = await versionStore();
  const current = state.templates[0];
  state.templates.push({ ...current, id: 't1-v3', version: 3 });
  state.templates.push({ ...current, id: 't1-draft', version: 4, published: false });
  state.note = 'Сохранить каталог и метаданные';
  persist();
  const api = createDemoApi(store);
  const before = store.getItem();
  await assert.rejects(api.assign({ ...request, targetId: 't1-draft', expectedRevision: 1 }), {
    code: 'VALIDATION',
  });
  assert.equal(store.getItem(), before);
  await api.assign({ ...request, ids: ['a1'], targetId: 't1-v3', expectedRevision: 1 });
  const saved = JSON.parse(store.getItem());
  assert.equal(saved.templates.length, 4);
  assert.equal(saved.note, state.note);
  assert.equal(saved.rows[0].snapshot.id, 't1-v3');
  const row = (await api.getRegistry()).rows[0];
  assert.equal(row.kitKey, 'ready');
  assert.equal(row.templateState.key, 'applied');
  await assert.rejects(api.assign({ ...request, targetId: 't2', expectedRevision: 1 }), {
    code: 'CONFLICT',
  });
  assert.equal(api.publishVersion, undefined);
  assert.equal(api.decideVersion, undefined);
});

test('schema 2: damaged versions and unknown schemas never overwrite stored data', async () => {
  const { store, state } = await versionStore();
  const invalid = [
    { ...state, schema: 99 },
    { ...state, workSequence: -1 },
    { ...state, templates: [...state.templates, state.templates[0]] },
    { ...state, rows: state.rows.map((row) => ({ ...row, obj: 'another-object' })) },
  ];
  const broken = structuredClone(state);
  broken.rows[1].snapshot.version = 100;
  invalid.push(broken);
  for (const data of invalid) {
    const raw = JSON.stringify(data);
    store.setItem('', raw);
    const api = createDemoApi(store);
    await assert.rejects(api.getRegistry(), { code: 'CORRUPT' });
    await assert.rejects(api.assign({ ...request, targetId: 't1', expectedRevision: 1 }), {
      code: 'CORRUPT',
    });
    assert.equal(store.getItem(), raw);
  }
});
test('«Решения по квартирам»: бейдж комплекта – та же проекция, что в реестре', async () => {
  const { kitBadges } = await import('./registry-view.ts');
  const { kitBadgeRow } = await import('./api/kit-badge-row.ts');
  const { freshCabinetState } = await import('./demo/initial-state.ts');
  const registry = await createDemoApi(memory()).getRegistry();
  const state = freshCabinetState();
  assert.ok(registry.rows.length > 5);
  for (const row of registry.rows) {
    const stored = state.rows.find((item) => item.id === row.id);
    assert.deepEqual(kitBadges(kitBadgeRow(stored, state.templates)), kitBadges(row), row.number);
  }
});
