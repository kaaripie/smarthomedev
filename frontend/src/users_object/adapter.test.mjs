// Сквозь демо-адаптер ЛК (тот же путь, что UI): поля сессии не перетирают данные команд.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApplicationApi } from '../demo/application-api.ts';

function adapter() {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
  return { api: createDemoApplicationApi(storage), mem };
}
const objectsOf = async (api, A, id) =>
  (await api.listEmployees({ ...A, state: 'all' })).items.find((p) => p.id === id).objects;

test('adapter: восстановление и выдача доступа применяют только выбранные объекты', async () => {
  const { api } = adapter();
  await api.switchDemoAccount({ actorId: 'admin' });
  const A = { role: 'admin', actorId: 'admin', objectId: 'o1' };
  const form = await api.getEmployeeForm(A);
  const { employee } = await api.createEmployee({
    ...A,
    givenName: 'Учебный',
    surname: 'Менеджер',
    email: ['adapter', 'example.invalid'].join('@'),
    accountRoles: ['manager'],
    expectedRevision: form.revision,
  });
  let rev = (await api.listEmployees(A)).revision;
  await api.deactivateEmployee({ ...A, personId: employee.id, expectedRevision: rev });
  rev = (await api.listEmployees(A)).revision;
  await api.restoreEmployee({
    ...A,
    personId: employee.id,
    accessObjectIds: ['o1'],
    expectedRevision: rev,
  });
  assert.deepEqual(await objectsOf(api, A, employee.id), ['Объект 1']);
  rev = (await api.listEmployees(A)).revision;
  await api.grantObjectAccess({
    ...A,
    personIds: [employee.id],
    accessObjectIds: ['o2'],
    expectedRevision: rev,
  });
  assert.deepEqual(await objectsOf(api, A, employee.id), ['Объект 1', 'Объект 2']);
  const access = await api.getEmployeeAccess({ ...A, personId: 'manager' });
  await api.updateEmployeeAccess({
    ...A,
    personId: 'manager',
    signature: access.signature,
    accountRoles: ['manager'],
    accessObjectIds: ['o1', 'o3'],
    expectedRevision: access.revision,
  });
  assert.deepEqual(await objectsOf(api, A, 'manager'), ['Объект 1', 'Отель 1']);
});

test('adapter: устаревший черновик команды отклоняется целиком', async () => {
  const { api, mem } = adapter();
  await api.switchDemoAccount({ actorId: 'rp' });
  const A = { role: 'rp', actorId: 'rp', objectId: 'o1' };
  const draft = await api.getTeamDraft(A);
  const sig = (id) => draft.items.find((p) => p.id === id).signature;
  const changes = ['w1', 'w2'].map((personId) => ({
    personId,
    include: false,
    signature: sig(personId),
  }));
  const team = await api.listObjectTeam(A);
  await api.revokeObjectAccess({ ...A, personId: 'w2', expectedRevision: team.revision });
  const before = JSON.stringify([...mem]);
  await assert.rejects(api.applyTeamChanges({ ...A, changes }), (e) => {
    assert.equal(e.code, 'CONFLICT');
    assert.equal(e.details.reason, 'teamChanged');
    return true;
  });
  assert.equal(JSON.stringify([...mem]), before);
  assert.ok((await api.listObjectTeam(A)).items.some((p) => p.id === 'w1'));
});
