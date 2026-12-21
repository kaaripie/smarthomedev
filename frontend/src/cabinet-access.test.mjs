import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationApi } from './api/application.ts';
import { readCabinetRoute, registryForWorkspace } from './cabinet-route.ts';

function memory() {
  const data = new Map();
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}
const setup = (storage) => createApplicationApi({ mode: 'demo', storage: storage || memory() });
const home = { objectId: 'o1' };
const login = (api, actorId) => api.switchDemoAccount({ actorId });

test('all five roles get their own session, section navigation and registry projection', async () => {
  const api = await setup();
  const byActor = {
    admin: ['apartments', 'templates', 'shipments', 'works', 'users', 'info'],
    rp: ['apartments', 'templates', 'shipments', 'works', 'users', 'info'],
    engineer: ['apartments', 'templates', 'works', 'users', 'info'],
    w1: ['apartments', 'info'],
    manager: ['apartments', 'info'],
  };
  for (const [actorId, sections] of Object.entries(byActor)) {
    await login(api, actorId);
    const workspace = await api.getWorkspace(home);
    const registry = await api.getRegistry(home);
    assert.equal(workspace.account.id, actorId);
    assert.deepEqual(
      workspace.sections.map((s) => s.id),
      sections,
    );
    assert.equal(registry.session.role, workspace.role);
    assert.equal(registry.session.actorId, actorId);
    // Р-137: внешняя проекция (только отгруженные) – у менеджера; Администратор видит всё.
    assert.equal(registry.rows.length, actorId === 'manager' ? 4 : 12);
    if (actorId === 'manager') assert.ok(registry.rows.every((row) => row.shipped));
    assert.deepEqual(Object.keys(registry.capabilities), [workspace.role]);
  }
});

test('forged actor, role, object membership and foreign row do not authorize any commands', async () => {
  const storage = memory(),
    api = await setup(storage);
  await login(api, 'manager');
  for (const [method, input] of [
    [
      'updateObjectInfo',
      { ...home, role: 'admin', actorId: 'admin', name: 'other', expectedRevision: 0 },
    ],
    ['revokeObjectAccess', { ...home, personId: 'w1', expectedRevision: 0 }],
    ['createShipment', { ...home, apartmentIds: ['a5'], role: 'rp' }],
    ['listObjectTeam', { ...home, role: 'admin' }],
    ['createTemplate', { ...home, actorId: 'engineer', name: 'forged', expectedRevision: 0 }],
    ['assign', { ...home, ids: ['a2'], kind: 'worker', targetId: 'w2', expectedRevision: 0 }],
  ])
    await assert.rejects(api[method](input), { code: 'FORBIDDEN' });
  const foreign = { objectId: 'o2', objectIds: ['o1', 'o2'] };
  for (const method of [
    'getRegistry',
    'getObjectInfo',
    'listObjectTeam',
    'listShipments',
    'listTemplateFamilies',
  ]) {
    await assert.rejects(api[method](foreign), { code: 'NOT_FOUND' });
  }
  await login(api, 'engineer');
  await assert.rejects(
    api.previewAssignment({ objectId: 'o2', ids: ['a1'], rowId: 'a1', kind: 'worker' }),
    { code: 'NOT_FOUND' },
  );
  await login(api, 'w1');
  await assert.rejects(
    api.takeAvailableApartment({
      ...home,
      role: 'tech',
      actorId: 'w2',
      rowId: 'a2',
      expectedRevision: 0,
    }),
    { code: 'FORBIDDEN' },
  );
  assert.equal((await api.getRegistry()).revision, 0);
  assert.equal(storage.getItem('smarthome-sdds-registry-v1'), null);
});

test('membership revoked in a different session invalidates existing readers immediately', async () => {
  const storage = memory(),
    owner = await setup(storage),
    worker = await setup(storage);
  await login(owner, 'rp');
  await login(worker, 'w1');
  assert.equal((await worker.getRegistry(home)).rows.length, 12);
  const result = await owner.revokeObjectAccess({ ...home, personId: 'w1', expectedRevision: 0 });
  assert.ok(result.pendingApartmentIds.includes('a3'));
  const paused = (await owner.getRegistry(home)).rows.find((row) => row.id === 'a3');
  assert.equal(paused.needsReassignment, true);
  assert.equal(paused.worker, 'w1');
  assert.equal(paused.kitStatus, 'K4');
  await assert.rejects(worker.getRegistry(home), { code: 'NOT_FOUND' });
  await assert.rejects(worker.startAssembly({ ...home, rowId: 'a2', expectedRevision: 1 }), {
    code: 'NOT_FOUND',
  });
  assert.deepEqual((await worker.getWorkspace(home)).sections, []);
  assert.equal(
    (await owner.getRegistry(home)).workers.some((p) => p.id === 'w1'),
    false,
  );
  await assert.rejects(
    owner.assign({ ...home, ids: ['a2'], kind: 'worker', targetId: 'w1', expectedRevision: 1 }),
    { code: 'NOT_FOUND' },
  );
  const preview = await owner.previewAssignment({ ...home, kind: 'worker', ids: ['a3'] });
  const changed = await owner.assign({
    ...home,
    kind: 'worker',
    ids: ['a3'],
    targetId: 'w2',
    expectedRevision: preview.revision,
  });
  assert.deepEqual(changed.changedIds, ['a3']);
  const next = (await owner.getRegistry(home)).rows.find((row) => row.id === 'a3');
  assert.equal(next.worker, 'w2');
  assert.equal(next.needsReassignment, undefined);
  assert.equal(next.kitStatus, 'K4');
});

test('shared state: shipment enters the registry once; an object with no rows stays empty', async () => {
  const api = await setup();
  await login(api, 'rp');
  const candidate = (await api.listShipmentCandidates(home)).items.find((item) => item.selectable);
  const initialHistory = (await api.listShipments(home)).items;
  assert.deepEqual(initialHistory.flatMap((entry) => entry.apartmentIds).sort(), [
    'a12',
    'a6',
    'a7',
    'a9',
  ]);
  const apartmentIds = [candidate.apartmentId],
    request = {
      ...home,
      apartmentIds,
      agreedApartmentIds: apartmentIds,
      date: '2026-12-08',
      basis: 'Демонстрационная передача',
      idempotencyKey: 'local-flow',
    };
  assert.ok((await api.checkShipment({ ...home, apartmentIds })).ok);
  await api.createShipment(request);
  await api.createShipment(request);
  assert.equal((await api.listShipments(home)).items.length, initialHistory.length + 1);
  await login(api, 'admin');
  assert.ok(
    (await api.getRegistry(home)).rows.some(
      (row) => row.id === candidate.apartmentId && row.shipped,
    ),
  );
  await assert.rejects(api.createShipment(request), { code: 'FORBIDDEN' });
  await login(api, 'engineer');
  const template = await api.createTemplate({
    objectId: 'o2',
    name: 'Демо второго объекта',
    expectedRevision: 1,
  });
  assert.equal(template.revision, 2);
  const catalog = await api.listTemplateFamilies({ objectId: 'o2' });
  assert.equal(catalog.families[0].name, 'Демо второго объекта');
  assert.ok(
    !(await api.listTemplateFamilies(home)).families.some((f) => f.name === 'Демо второго объекта'),
  );
  assert.deepEqual((await api.getRegistry({ objectId: 'o2' })).rows, []);
});

test('registry route binder rejects mixed identity/object replies and parses malformed deep links without fallback', async () => {
  assert.deepEqual(readCabinetRoute('#/objects/%E0%A4%A/templates'), { page: 'unavailable' });
  const workspace = { selectedObjectId: 'o2', account: { id: 'rp' }, role: 'rp' };
  const api = {
    getRegistry: async (input) => ({
      objectId: input.objectId,
      session: { actorId: 'admin', role: 'rp' },
    }),
  };
  await assert.rejects(
    registryForWorkspace(api, workspace).getRegistry(),
    /Контекст сессии изменился/,
  );
});
