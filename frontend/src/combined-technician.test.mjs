import { unpackStoredKitState } from './api/kit-lifecycle.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationApi } from './api/application.ts';
import { assemblyManifest, preparationChecks } from './api/assembly-start.ts';
import { initialRegistryState } from './demo/initial-state.ts';
import { ensureUsersObjectState } from './users_object/methods.ts';
import { registryForWorkspace } from './cabinet-route.ts';
import { filterRegistryRows } from './registry-view.ts';
import { technicianAccess } from './technician-access.ts';

const key = 'smarthome-sdds-registry-v1',
  scope = { objectId: 'o1' };
function fixture() {
  const state = initialRegistryState(),
    row = state.rows.find((item) => item.id === 'a2');
  row.worker = null;
  row.snapshot.positions = [{ code: 'H1', type: 'head-hub', model: 'hub' }];
  const data = new Map([[key, JSON.stringify(state)]]);
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
}
async function enter(api, actorId) {
  await api.switchDemoAccount({ actorId });
  const workspace = await api.getWorkspace(scope),
    bound = registryForWorkspace(api, workspace);
  return { workspace, bound, dto: await bound.getRegistry() };
}
test('quick claim follows the current explicit role and object, not the historical fixture ID', async () => {
  const storage = fixture(),
    state = ensureUsersObjectState(unpackStoredKitState(JSON.parse(storage.getItem(key))));
  state.people.find((p) => p.id === 'rp2').roles = ['tech'];
  storage.setItem(key, JSON.stringify(state));
  const api = await createApplicationApi({ mode: 'demo', storage }),
    { bound, dto } = await enter(api, 'rp2');
  assert.equal(dto.session.role, 'tech');
  assert.deepEqual(dto.technician, { work: true, quickClaim: true });
  await assert.rejects(
    bound.assign({ kind: 'worker', ids: ['a2'], targetId: 'rp2', expectedRevision: dto.revision }),
    { code: 'FORBIDDEN' },
  );
  const result = await bound.takeAvailableApartment({
    rowId: 'a2',
    expectedRevision: dto.revision,
  });
  assert.equal(result.actorId, 'rp2');
  assert.equal(
    unpackStoredKitState(JSON.parse(storage.getItem(key))).rows.find((r) => r.id === 'a2')
      .kitStatus,
    'K2',
  );
});
test('one RP+tech login: assign via normal preview, start and pause the assigned apartment; never quick-claim', async () => {
  const storage = fixture(),
    api = await createApplicationApi({ mode: 'demo', storage });
  const { workspace, bound, dto } = await enter(api, 'rp2');
  assert.equal(workspace.role, 'rp');
  assert.deepEqual(dto.technician, { work: true, quickClaim: false });
  const before = storage.getItem(key);
  for (const payload of [{}, { role: 'tech' }])
    await assert.rejects(
      api.takeAvailableApartment({
        ...scope,
        rowId: 'a2',
        expectedRevision: dto.revision,
        ...payload,
      }),
      { code: 'FORBIDDEN' },
    );
  const preview = await bound.previewAssignment({ kind: 'worker', ids: ['a2'] });
  assert.equal(preview.role, 'rp');
  assert.equal(preview.items[0].eligible, true);
  assert.equal(storage.getItem(key), before);
  const assigned = await bound.assign({
    kind: 'worker',
    ids: ['a2'],
    targetId: 'rp2',
    expectedRevision: preview.revision,
  });
  assert.deepEqual(assigned.changedIds, ['a2']);
  const updated = await bound.getRegistry(),
    row = updated.rows.find((r) => r.id === 'a2');
  assert.deepEqual(
    filterRegistryRows(updated.rows, { worker: 'rp2' }).map((r) => r.id),
    ['a2'],
  );
  const request = {
    rowId: 'a2',
    token: assemblyManifest(row, updated.templates).token,
    expectedRevision: updated.revision,
    confirmations: Object.fromEntries(preparationChecks.map((c) => [c.key, true])),
  };
  await assert.rejects(api.startAssembly({ ...scope, ...request, actorId: 'w1' }), {
    code: 'FORBIDDEN',
  });
  const result = await bound.startAssembly(request);
  assert.equal(result.actorId, 'rp2');
  await bound.changeWorkSession({
    rowId: 'a2',
    action: 'pause',
    pauseReason: 'Неисправность',
    expectedRevision: result.revision,
  });
  const persisted = unpackStoredKitState(JSON.parse(storage.getItem(key))).rows.find(
    (r) => r.id === 'a2',
  );
  assert.equal(persisted.worker, 'rp2');
  assert.equal(persisted.assemblyStart.actorId, 'rp2');
  assert.equal(persisted.paused, true);
  assert.equal(persisted.workSessionHistory.at(-1).actorId, 'rp2');
});
test('plain RP/admin have assignment but no worker session; pure tech keeps quick-claim; revoking tech fails closed', async () => {
  const storage = fixture(),
    api = await createApplicationApi({ mode: 'demo', storage });
  for (const actor of ['rp', 'admin']) {
    const { dto } = await enter(api, actor);
    assert.deepEqual(dto.technician, { work: false, quickClaim: false });
    // Р-137: назначает наладчика РП интегратора; Администратор (застройщик) – нет.
    assert.equal(dto.capabilities[dto.session.role].worker, actor === 'rp');
    for (const input of [{}, { role: 'tech' }, { commission: true, roles: ['tech'] }])
      await assert.rejects(api.startAssembly({ ...scope, ...input, rowId: 'a2' }), {
        code: 'FORBIDDEN',
      });
  }
  const { dto } = await enter(api, 'w1');
  assert.deepEqual(dto.technician, { work: true, quickClaim: true });
  const { bound } = await enter(api, 'rp2');
  const state = unpackStoredKitState(JSON.parse(storage.getItem(key)));
  // Persist the account directory via an ordinary assignment, then revoke its tech membership.
  await bound.assign({
    kind: 'worker',
    ids: ['a2'],
    targetId: 'rp2',
    expectedRevision: state.revision,
  });
  const next = unpackStoredKitState(JSON.parse(storage.getItem(key)));
  next.people.find((p) => p.id === 'rp2').roles = ['rp'];
  storage.setItem(key, JSON.stringify(next));
  await assert.rejects(bound.startAssembly({ rowId: 'a2', expectedRevision: next.revision }), {
    code: 'FORBIDDEN',
  });
  assert.equal((await bound.getRegistry()).technician.work, false);
  await enter(api, 'admin');
  await assert.rejects(bound.previewAssignment({ kind: 'worker', ids: ['a2'] }), {
    code: 'FORBIDDEN',
  });
});
test('only mine uses the service assignee, not the original installer', () => {
  const rows = [
    { id: 'one', worker: 'rp2', service: { worker: 'w1' } },
    { id: 'two', worker: 'w1', workCase: { kind: 'service', workerId: 'rp2' } },
    { id: 'three', worker: 'rp2', service: {} },
  ];
  assert.deepEqual(
    filterRegistryRows(rows, { worker: 'rp2' }).map((r) => r.id),
    ['two'],
  );
  assert.deepEqual(
    filterRegistryRows(rows, { worker: 'none' }).map((r) => r.id),
    ['three'],
  );
});
test('HTTP DTO: staffing alone, primary RP/admin, client roles, or a stale grant cannot enable technician controls', () => {
  const workspace = { account: { id: 'u', active: true, roles: ['rp', 'tech'] }, role: 'rp' };
  const dto = { workers: [{ id: 'u' }], capabilities: { rp: { worker: true, commission: true } } };
  assert.deepEqual(technicianAccess(workspace, dto), { work: true, quickClaim: false });
  for (const override of [
    { worker: true },
    { worker: true, commission: false },
    { worker: true, commission: 'true' },
  ])
    assert.equal(
      technicianAccess(workspace, { ...dto, capabilities: { rp: override } }).work,
      false,
    );
  for (const primary of ['rp', 'admin'])
    assert.equal(
      technicianAccess(
        { role: primary, account: { id: 'u', active: true, roles: [primary] } },
        { ...dto, capabilities: { [primary]: { commission: true, worker: true } } },
      ).work,
      false,
    );
  assert.equal(technicianAccess(workspace, { ...dto, workers: [] }).work, false);
  assert.equal(
    technicianAccess(
      { ...workspace, account: { ...workspace.account, roles: ['rp', 'tech', 'admin'] } },
      dto,
    ).work,
    false,
  );
  assert.equal(
    technicianAccess({ ...workspace, account: { ...workspace.account, active: false } }, dto).work,
    false,
  );
});
