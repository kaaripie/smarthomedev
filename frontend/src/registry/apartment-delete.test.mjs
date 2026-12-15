// Р-03 «Удалить квартиру можно только в К1 и К2» на границе API ЛК: роль инженера, порядок
// проверок, 409 вне К1/К2, ревизия, аудит, кнопка только по allowedActions карточки, HTTP-маршрут.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApplicationApi } from '../demo/application-api.ts';
import { applicationRoutes } from '../api/http-application.ts';
import { unpackStoredKitState } from '../api/kit-lifecycle.ts';
import {
  APARTMENT_NOT_DELETABLE,
  apartmentKitStatus,
  canDeleteApartment,
  deleteApartmentRequestFields,
  deleteApartmentTexts,
} from './apartment-delete.ts';

const KEY = 'smarthome-sdds-registry-v1';
function setup() {
  const memory = new Map();
  const storage = {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, String(value)),
    removeItem: (key) => memory.delete(key),
  };
  const raw = () => unpackStoredKitState(JSON.parse(memory.get(KEY)));
  return { api: createDemoApplicationApi(storage), raw };
}
async function refused(promise, code, check = () => {}) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code);
    check(error);
    return true;
  });
}
const command = (registry, apartmentId) => ({
  objectId: 'o1',
  apartmentId,
  expectedRevision: registry.revision,
});

test('правило: удаляемы только К1 и К2, только инженер своего объекта', async () => {
  const { api } = setup();
  const registry = await api.getRegistry({ objectId: 'o1' });
  const services = registry.services || [];
  for (const row of registry.rows) {
    const status = apartmentKitStatus(row, services);
    const ctx = { role: 'engineer', objectId: 'o1', services };
    assert.equal(canDeleteApartment(row, ctx), ['K1', 'K2'].includes(status), row.id);
    assert.equal(canDeleteApartment(row, { ...ctx, role: 'admin' }), false);
    assert.equal(canDeleteApartment(row, { ...ctx, objectId: 'o2' }), false);
  }
  assert.ok(canDeleteApartment(registry.rows[0], { roles: ['rp', 'engineer'], objectId: 'o1' }));
});

for (const id of ['a1', 'a2']) {
  test(`инженер удаляет квартиру ${id} (К1/К2): строка исчезает, ревизия +1, аудит`, async () => {
    const { api, raw } = setup();
    const registry = await api.getRegistry({ objectId: 'o1' });
    const row = registry.rows.find((item) => item.id === id);
    const card = await api.getApartmentWorkspace({ objectId: 'o1', rowId: id });
    assert.ok(card.allowedActions.includes('deleteApartment'));
    const result = await api.deleteApartment(command(registry, id));
    assert.equal(result.apartmentId, id);
    assert.equal(result.revision, registry.revision + 1);
    assert.equal(result.message, deleteApartmentTexts.done(row.number));
    const after = await api.getRegistry({ objectId: 'o1' });
    assert.equal(after.revision, registry.revision + 1);
    assert.equal(
      after.rows.some((item) => item.id === id),
      false,
    );
    assert.equal(after.rows.length, registry.rows.length - 1);
    const state = raw();
    assert.equal(
      state.rows.some((item) => item.id === id),
      false,
    );
    assert.equal(
      (state.services || []).some((item) => item.apt === id),
      false,
    );
    assert.equal(state.registryAudit[0].role, 'engineer');
    assert.equal(state.registryAudit[0].text, deleteApartmentTexts.audit(row.number, 'Объект 1'));
    await refused(api.getApartmentWorkspace({ objectId: 'o1', rowId: id }), 'NOT_FOUND');
  });
}

test('вне К1/К2 – 409 BLOCKED с причиной и статусом, без записи; кнопки в карточке нет', async () => {
  const { api } = setup();
  const registry = await api.getRegistry({ objectId: 'o1' });
  for (const row of registry.rows.filter((item) => !['a1', 'a2'].includes(item.id))) {
    const card = await api.getApartmentWorkspace({ objectId: 'o1', rowId: row.id });
    assert.equal(card.allowedActions.includes('deleteApartment'), false, row.id);
    await refused(api.deleteApartment(command(registry, row.id)), 'BLOCKED', (error) => {
      assert.equal(error.reason, APARTMENT_NOT_DELETABLE);
      assert.ok(!['K1', 'K2'].includes(error.details.status));
    });
  }
  assert.equal((await api.getRegistry({ objectId: 'o1' })).revision, registry.revision);
});

test('порядок проверок: право → форма → объект/квартира → ревизия', async () => {
  const { api } = setup();
  const registry = await api.getRegistry({ objectId: 'o1' });
  await refused(api.deleteApartment({ ...command(registry, 'a1'), extra: 1 }), 'VALIDATION');
  await refused(api.deleteApartment({ ...command(registry, 'a1'), objectId: 'o2' }), 'NOT_FOUND');
  await refused(api.deleteApartment({ ...command(registry, 'nope') }), 'NOT_FOUND');
  await refused(
    api.deleteApartment({ ...command(registry, 'a1'), expectedRevision: registry.revision + 5 }),
    'CONFLICT',
    (error) => assert.equal(error.reason, 'REVISION_MISMATCH'),
  );
  for (const actorId of ['admin', 'rp', 'w1', 'dev', 'manager']) {
    await api.switchDemoAccount({ actorId });
    const own = await api.getRegistry({ objectId: 'o1' }).catch(() => registry);
    await refused(api.deleteApartment(command(own, 'a1')), 'FORBIDDEN');
    // Роль из тела не принимается – только из сессии.
    await refused(api.deleteApartment({ ...command(own, 'a1'), role: 'engineer' }), 'FORBIDDEN');
  }
  await api.switchDemoAccount({ actorId: 'engineer' });
  assert.equal((await api.getRegistry({ objectId: 'o1' })).rows.length, registry.rows.length);
});

test('HTTP-контракт: POST /commands/delete-apartment с ревизией', () => {
  assert.equal(applicationRoutes.deleteApartment, '/commands/delete-apartment');
  assert.deepEqual(
    [...deleteApartmentRequestFields],
    ['objectId', 'apartmentId', 'expectedRevision'],
  );
});
