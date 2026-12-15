// Р-04 «Удалить объект можно только без отгруженных квартир, иначе – архив объекта»: администратор
// на «Об объекте». Действие выбирает сервер (lifecycle.actions), команды повторяют проверку,
// 409 с причиной, каскад удаления, архив – только чтение реквизитов и состава квартир.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../api/demo.ts';
import { initialRegistryState } from '../demo/initial-state.ts';
import { createDemoApplicationApi } from '../demo/application-api.ts';
import { createUsersObjectMethods, ensureUsersObjectState } from './methods.ts';
import { usersObjectRoutes, usersObjectRequestFields } from './routes.ts';
import {
  OBJECT_ARCHIVED,
  OBJECT_HAS_ACTIVE_WORK,
  OBJECT_NOT_ARCHIVED,
  OBJECT_HAS_SHIPPED,
  OBJECT_NOTHING_SHIPPED,
  objectLifecycleTexts as texts,
} from './object-lifecycle.ts';

function harness(mutate = () => {}) {
  let state = ensureUsersObjectState(initialRegistryState());
  mutate(state);
  let saves = 0;
  const api = createUsersObjectMethods({
    read: () => structuredClone(state),
    save: (next) => {
      saves++;
      state = structuredClone(next);
    },
    ApiError,
  });
  return { api, state: () => state, saves: () => saves };
}
function demo() {
  const memory = new Map();
  return createDemoApplicationApi({
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, String(value)),
    removeItem: (key) => memory.delete(key),
  });
}
const rejects = (promise, code, reason) =>
  assert.rejects(promise, (error) => {
    assert.equal(error.code, code);
    if (reason) assert.equal(error.reason, reason);
    return true;
  });
// В o2 переносятся неотгруженные квартиры a1 (К1) и a3 (К3) – объект «в работе», без отгрузок.
const withWork = (state) => {
  for (const row of state.rows) if (['a1', 'a3'].includes(row.id)) row.obj = 'o2';
  state.services = [...(state.services || []), { id: 'T-x', kind: 'request', apt: 'a3' }];
};
// В o2 – только a1 (К1) и a2 (К2): ни наладки, ни работ, объект можно удалить (Р-128).
const idle = (state) => {
  for (const row of state.rows) if (['a1', 'a2'].includes(row.id)) row.obj = 'o2';
  state.services = [
    ...(state.services || []),
    { id: 'T-x', kind: 'request', apt: 'a2', status: 'Отозвана' },
  ];
};
const info = (api, objectId, actorId = 'admin') => api.getObjectInfo({ actorId, objectId });

test('маршруты и поля команд: POST /commands/ с ревизией', () => {
  assert.equal(usersObjectRoutes.deleteObject, '/commands/delete-object');
  assert.equal(usersObjectRoutes.archiveObject, '/commands/archive-object');
  assert.deepEqual([...usersObjectRequestFields.deleteObject], ['objectId', 'expectedRevision']);
  assert.deepEqual([...usersObjectRequestFields.archiveObject], ['objectId', 'expectedRevision']);
});

test('lifecycle: с отгруженными – только архив, без отгруженных – только удаление, не admin – ничего', async () => {
  const { api } = harness(idle);
  const o1 = await info(api, 'o1');
  assert.deepEqual(o1.lifecycle, {
    archived: false,
    apartments: 10,
    shipped: 4,
    actions: ['archiveObject'],
    blockers: {},
  });
  const o2 = await info(api, 'o2');
  assert.deepEqual(o2.lifecycle, {
    archived: false,
    apartments: 2,
    shipped: 0,
    actions: ['deleteObject'],
    blockers: {},
  });
  for (const actorId of ['rp', 'engineer']) {
    const view = await info(api, 'o1', actorId).catch(() => null);
    if (view) assert.deepEqual(view.lifecycle.actions, [], actorId);
  }
});

test('удаление объекта без отгруженных: каскад квартир, заявок, шаблонов и доступа, аудит', async () => {
  const { api, state } = harness(idle);
  const before = await info(api, 'o2');
  const result = await api.deleteObject({
    actorId: 'admin',
    objectId: 'o2',
    expectedRevision: before.revision,
  });
  assert.equal(result.deleted, true);
  assert.equal(result.apartments, 2);
  assert.equal(result.message, texts.deleted('Объект 2'));
  const after = state();
  assert.equal(
    after.objects.some((item) => item.id === 'o2'),
    false,
  );
  assert.equal(
    after.rows.some((row) => row.obj === 'o2'),
    false,
  );
  assert.deepEqual(after.deletedApartmentIds, ['a1', 'a2']);
  assert.equal(
    (after.services || []).some((item) => item.apt === 'a2'),
    false,
  );
  assert.equal(
    after.templates.some((item) => item.obj === 'o2'),
    false,
  );
  assert.ok(after.people.every((person) => !person.objects.includes('o2')));
  assert.equal(after.rows.filter((row) => row.obj === 'o1').length, 10);
  // Доступа к объекту больше нет ни у кого.
  await assert.rejects(info(api, 'o2'), (error) => ['FORBIDDEN', 'NOT_FOUND'].includes(error.code));
});

test('удаление объекта с отгруженными – 409 OBJECT_HAS_SHIPPED без записи', async () => {
  const { api, saves } = harness();
  const o1 = await info(api, 'o1');
  const count = saves();
  await rejects(
    api.deleteObject({ actorId: 'admin', objectId: 'o1', expectedRevision: o1.revision }),
    'BLOCKED',
    OBJECT_HAS_SHIPPED,
  );
  assert.equal(saves(), count);
});

test('архив: только при отгруженных, повторно – 409; реквизиты и удаление закрыты', async () => {
  const { api, state } = harness(withWork);
  const o2 = await info(api, 'o2');
  await rejects(
    api.archiveObject({ actorId: 'admin', objectId: 'o2', expectedRevision: o2.revision }),
    'BLOCKED',
    OBJECT_NOTHING_SHIPPED,
  );
  const o1 = await info(api, 'o1');
  const result = await api.archiveObject({
    actorId: 'admin',
    objectId: 'o1',
    expectedRevision: o1.revision,
  });
  assert.equal(result.message, texts.archivedDone('Объект 1'));
  assert.equal(result.object.archived, true);
  assert.equal(state().objects.find((item) => item.id === 'o1').archived, true);
  const archived = await info(api, 'o1');
  assert.equal(archived.editable, false);
  assert.deepEqual(archived.lifecycle.actions, ['restoreObject']);
  assert.equal(archived.lifecycle.archived, true);
  for (const name of ['archiveObject', 'deleteObject'])
    await rejects(
      api[name]({ actorId: 'admin', objectId: 'o1', expectedRevision: archived.revision }),
      'BLOCKED',
      name === 'archiveObject' ? OBJECT_ARCHIVED : OBJECT_HAS_SHIPPED,
    );
  await rejects(
    api.updateObjectInfo({
      actorId: 'admin',
      objectId: 'o1',
      expectedRevision: archived.revision,
      ...archived.object,
    }),
    'BLOCKED',
    OBJECT_ARCHIVED,
  );
});

test('только администратор; устаревшая ревизия – CONFLICT', async () => {
  const { api } = harness(idle);
  const o2 = await info(api, 'o2');
  for (const actorId of ['rp', 'engineer', 'dev', 'manager'])
    await assert.rejects(
      api.deleteObject({ actorId, objectId: 'o2', expectedRevision: o2.revision }),
      (error) => ['FORBIDDEN', 'NOT_FOUND'].includes(error.code),
    );
  await rejects(
    api.deleteObject({ actorId: 'admin', objectId: 'o2', expectedRevision: o2.revision - 1 }),
    'CONFLICT',
  );
});

test('демо-эмулятор: удаление объекта переживает перечитывание, архивный объект без новых квартир', async () => {
  const api = demo();
  await api.switchDemoAccount({ actorId: 'admin' });
  const o2 = await api.getObjectInfo({ objectId: 'o2' });
  await api.deleteObject({ objectId: 'o2', expectedRevision: o2.revision });
  const workspace = await api.getWorkspace({ page: 'apartments' });
  assert.equal(
    workspace.objects.some((item) => item.id === 'o2'),
    false,
  );
  assert.ok(workspace.objects.some((item) => item.id === 'o1'));
  const o1 = await api.getObjectInfo({ objectId: 'o1' });
  await api.archiveObject({ objectId: 'o1', expectedRevision: o1.revision });
  const after = await api.getWorkspace({ page: 'apartments' });
  assert.equal(after.objects.find((item) => item.id === 'o1').archived, true);
  await api.switchDemoAccount({ actorId: 'engineer' });
  const registry = await api.getRegistry({ objectId: 'o1' });
  assert.equal(registry.capabilities.engineer.apartments, false);
  await rejects(
    api.createApartment({ objectId: 'o1', number: '999', expectedRevision: registry.revision }),
    'BLOCKED',
    OBJECT_ARCHIVED,
  );
  await rejects(
    api.deleteApartment({ objectId: 'o1', apartmentId: 'a1', expectedRevision: registry.revision }),
    'BLOCKED',
    OBJECT_ARCHIVED,
  );
  const card = await api.getApartmentWorkspace({ objectId: 'o1', rowId: 'a1' });
  assert.equal(card.allowedActions.includes('deleteApartment'), false);
});

test('Р-128: без отгрузок, но с наладкой или работами – удалить нельзя, причина в lifecycle и 409', async () => {
  const cases = [
    ['квартира вне К1/К2', withWork, ['201']],
    [
      'открытая доработка в К2',
      (state) => {
        idle(state);
        state.rows.find((row) => row.id === 'a2').returnToWork = { status: 'Активен' };
      },
      ['102'],
    ],
    [
      'открытый сервис в К1',
      (state) => {
        idle(state);
        state.services.push({ id: 'T-open', kind: 'request', apt: 'a1', status: 'Подтверждена' });
      },
      ['101'],
    ],
  ];
  for (const [name, mutate, numbers] of cases) {
    const { api, state, saves } = harness(mutate);
    const o2 = await info(api, 'o2');
    const blocker = o2.lifecycle.blockers.deleteObject;
    assert.deepEqual(o2.lifecycle.actions, ['deleteObject'], name);
    assert.equal(blocker.reason, OBJECT_HAS_ACTIVE_WORK, name);
    assert.deepEqual(blocker.apartments, numbers, name);
    assert.equal(blocker.message, texts.activeWork(numbers), name);
    assert.match(blocker.message, /^Удалить нельзя: /);
    const count = saves();
    await assert.rejects(
      api.deleteObject({ actorId: 'admin', objectId: 'o2', expectedRevision: o2.revision }),
      (error) => {
        assert.equal(error.code, 'CONFLICT', name);
        assert.equal(error.reason, OBJECT_HAS_ACTIVE_WORK, name);
        assert.deepEqual(error.details.apartments, numbers, name);
        return true;
      },
    );
    assert.equal(saves(), count, name);
    assert.ok(
      state().objects.some((item) => item.id === 'o2'),
      name,
    );
  }
});

test('Р-128: «Вернуть из архива» – только администратор, объект снова редактируется', async () => {
  const { api, state } = harness();
  const o1 = await info(api, 'o1');
  await rejects(
    api.restoreObject({ actorId: 'admin', objectId: 'o1', expectedRevision: o1.revision }),
    'BLOCKED',
    OBJECT_NOT_ARCHIVED,
  );
  await api.archiveObject({ actorId: 'admin', objectId: 'o1', expectedRevision: o1.revision });
  const archived = await info(api, 'o1');
  for (const actorId of ['rp', 'engineer', 'dev', 'manager'])
    await assert.rejects(
      api.restoreObject({ actorId, objectId: 'o1', expectedRevision: archived.revision }),
      (error) => ['FORBIDDEN', 'NOT_FOUND'].includes(error.code),
    );
  await rejects(
    api.restoreObject({
      actorId: 'admin',
      objectId: 'o1',
      expectedRevision: archived.revision - 1,
    }),
    'CONFLICT',
  );
  const result = await api.restoreObject({
    actorId: 'admin',
    objectId: 'o1',
    expectedRevision: archived.revision,
  });
  assert.equal(result.message, texts.restored('Объект 1'));
  assert.equal(result.object.archived, undefined);
  const object = state().objects.find((item) => item.id === 'o1');
  assert.equal(object.archived, undefined);
  assert.equal(object.archivedAt, undefined);
  assert.ok(state().audit.some((entry) => /возвращён из архива/.test(entry.text)));
  const restored = await info(api, 'o1');
  assert.equal(restored.editable, true);
  assert.deepEqual(restored.lifecycle.actions, ['archiveObject']);
  const saved = await api.updateObjectInfo({
    actorId: 'admin',
    objectId: 'o1',
    expectedRevision: restored.revision,
    name: 'Объект 1',
    address: 'Новый адрес',
    customer: restored.object.customer,
  });
  assert.ok(saved.object);
  assert.equal((await info(api, 'o1')).object.address, 'Новый адрес');
});

test('Р-128 в демо-эмуляторе: после возврата из архива инженер снова добавляет и удаляет квартиры', async () => {
  const api = demo();
  await api.switchDemoAccount({ actorId: 'admin' });
  const o1 = await api.getObjectInfo({ objectId: 'o1' });
  await api.archiveObject({ objectId: 'o1', expectedRevision: o1.revision });
  const archived = await api.getObjectInfo({ objectId: 'o1' });
  await api.restoreObject({ objectId: 'o1', expectedRevision: archived.revision });
  const workspace = await api.getWorkspace({ page: 'apartments' });
  assert.equal(workspace.objects.find((item) => item.id === 'o1').archived, undefined);
  await api.switchDemoAccount({ actorId: 'engineer' });
  const registry = await api.getRegistry({ objectId: 'o1' });
  assert.equal(registry.capabilities.engineer.apartments, true);
  const card = await api.getApartmentWorkspace({ objectId: 'o1', rowId: 'a1' });
  assert.ok(card.allowedActions.includes('deleteApartment'));
  await api.deleteApartment({
    objectId: 'o1',
    apartmentId: 'a1',
    expectedRevision: registry.revision,
  });
});
