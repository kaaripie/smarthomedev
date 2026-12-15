import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../api/demo.ts';
import { initialRegistryState } from '../demo/initial-state.ts';
import { createUsersObjectMethods, ensureUsersObjectState } from './methods.ts';
import { usersObjectRoutes, usersObjectRequestFields } from './routes.ts';
import { messages } from './texts.ts';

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

const rejects = (promise, code, message) =>
  assert.rejects(promise, (error) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.code, code);
    if (message) assert.equal(error.message, message);
    return true;
  });

test('маршруты: методы есть у эмулятора, поля описаны, команды – /commands/', () => {
  const { api } = harness();
  for (const [name, path] of Object.entries(usersObjectRoutes)) {
    assert.equal(typeof api[name], 'function', name);
    assert.ok(usersObjectRequestFields[name], name);
    const command = path.startsWith('/commands/');
    // Команды: общая ревизия либо (состав команды) отпечатки записей в changes.
    const fields = usersObjectRequestFields[name];
    assert.equal(command, fields.includes('expectedRevision') || name === 'applyTeamChanges', name);
    if (name === 'applyTeamChanges') assert.ok(fields.includes('changes'));
    // HTTP-клиент удаляет поля сессии; операция не может на них опираться.
    for (const reserved of ['role', 'roles', 'actorId', 'objectIds', 'displayName'])
      assert.ok(!fields.includes(reserved), `${name}: поле сессии ${reserved}`);
  }
  assert.equal(typeof api.listDemoAccounts, 'function');
});

const navOf = async (api, actorId, objectId) =>
  (await api.getWorkspace({ actorId, objectId, page: 'apartments' })).sections
    .map((s) => s.label)
    .join(' | ');

test('getWorkspace: меню разделов для всех ролей и двойной роли', async () => {
  const { api } = harness();
  const full = 'Квартиры | Шаблоны | Отгрузки | Работы | Пользователи | Об объекте';
  assert.equal(await navOf(api, 'admin', 'o1'), full);
  assert.equal(await navOf(api, 'rp', 'o1'), full);
  assert.equal(await navOf(api, 'rp2', 'o1'), full);
  assert.equal(
    await navOf(api, 'engineer', 'o1'),
    'Квартиры | Шаблоны | Работы | Пользователи | Об объекте',
  );
  assert.equal(
    await navOf(api, 'dev', 'o1'),
    'Квартиры | Отгрузки | Работы | Пользователи | Об объекте',
  );
  assert.equal(await navOf(api, 'w1', 'o1'), 'Квартиры | Об объекте');
  assert.equal(await navOf(api, 'manager', 'o1'), 'Квартиры | Об объекте');
  assert.equal(await navOf(api, 'admin', 'o3'), 'Помещения | Пользователи | Об объекте');
});

test('getWorkspace: аккаунт, роли, объекты и роль для реестра', async () => {
  const { api } = harness();
  const admin = await api.getWorkspace({ actorId: 'admin', objectId: 'o1' });
  assert.deepEqual(admin.account, {
    id: 'admin',
    displayName: 'Администратор Демо',
    email: 'admin@demo.invalid',
    initials: 'АД',
    roles: ['admin'],
    roleLabels: ['Администратор'],
    side: 'integrator',
    active: true,
  });
  assert.deepEqual(
    admin.objects.map((o) => o.id),
    ['o1', 'o2', 'o3'],
  );
  assert.equal(admin.canCreateObject, true);
  assert.equal(admin.selectedObjectId, 'o1');
  assert.equal(admin.crumb, 'Объект 1');
  assert.equal(admin.capabilities.create_object, 'write');
  assert.equal(typeof admin.revision, 'number');

  const dev = await api.getWorkspace({ actorId: 'dev', objectId: 'o1' });
  assert.equal(dev.role, 'dev');
  assert.deepEqual(dev.account.roles, ['dev']);
  assert.equal(dev.account.side, 'developer');
  assert.equal(dev.registryRole, null);
  assert.equal(dev.capabilities.shipments, 'read');
  const manager = await api.getWorkspace({ actorId: 'manager', objectId: 'o1' });
  assert.equal(manager.role, 'manager');
  assert.equal(manager.capabilities.invitations, 'write');

  const double = await api.getWorkspace({ actorId: 'rp2', objectId: 'o1' });
  assert.equal(double.role, 'rp');
  assert.equal(double.registryRole, 'rp');
  assert.deepEqual(double.account.roleLabels, ['РП интегратора', 'Наладчик']);
  assert.equal(double.capabilities.commissioning, 'write', 'максимум по ролям');
  assert.equal(double.capabilities.service_work, 'write');
  assert.equal(double.capabilities.registry, 'none');
  assert.equal(double.canCreateObject, false);

  const tech = await api.getWorkspace({ actorId: 'w1', objectId: 'o1', page: 'users' });
  assert.equal(tech.registryRole, 'tech');
  assert.deepEqual(tech.screen, {
    screen: 'empty',
    title: 'Нет доступа',
    hint: 'Просмотр команды недоступен.',
  });
});

test('getWorkspace: явный недоступный объект не подменяется', async () => {
  const { api } = harness();
  const rp = await api.getWorkspace({ actorId: 'rp', objectId: 'o3', page: 'info' });
  assert.equal(rp.objectId, 'o3');
  assert.equal(rp.selectedObjectId, null);
  assert.equal(rp.defaultObjectId, 'o1');
  assert.deepEqual(rp.sections, []);
  assert.equal(rp.crumb, 'Объекты');
  assert.equal(rp.capabilities.info, 'none');
  assert.equal(rp.capabilities.allpeople, 'write', 'глобальные ключи без объекта');
  assert.deepEqual(rp.screen, {
    screen: 'empty',
    title: 'Нет доступных объектов',
    hint: 'Обратитесь к Администратору.',
  });
  const missing = await api.getWorkspace({ actorId: 'admin', objectId: 'o999' });
  assert.equal(missing.selectedObjectId, null);
  assert.deepEqual(missing.sections, []);
  const none = await api.getWorkspace({ actorId: 'admin' });
  assert.equal(none.selectedObjectId, null);
  assert.equal(none.defaultObjectId, 'o1');
  // Предметные чтения по недоступному объекту – запрет, без данных.
  await rejects(api.listObjectTeam({ actorId: 'rp', objectId: 'o3' }), 'FORBIDDEN');
  await rejects(api.getObjectInfo({ actorId: 'rp', objectId: 'o3' }), 'FORBIDDEN');
  await rejects(
    api.getAccountRoles({ actorId: 'rp', objectId: 'o3', personId: 'admin' }),
    'FORBIDDEN',
  );
});

test('пустые people/objects – реально пусто, синтетика только при отсутствии полей', async () => {
  const empty = ensureUsersObjectState({ revision: 0, rows: [], objects: [], people: [] });
  assert.deepEqual(empty.objects, []);
  assert.deepEqual(empty.people, []);
  const seeded = ensureUsersObjectState({ revision: 0, rows: [] });
  assert.equal(seeded.people.length, 9);
  assert.equal(seeded.objects.length, 3);
  assert.throws(() => ensureUsersObjectState({ objects: {}, people: [] }), TypeError);
  const { api } = harness((s) => {
    s.objects = [];
  });
  const ws = await api.getWorkspace({ actorId: 'admin', objectId: 'o1' });
  assert.deepEqual(ws.objects, []);
  assert.equal(ws.objectPlaceholder, 'Нет доступных объектов');
  await rejects(api.getObjectInfo({ actorId: 'admin', objectId: 'o1' }), 'FORBIDDEN');
});

test('role/actorId – только идентичность, фильтр ролей – filterRole', async () => {
  const { api } = harness();
  const team = await api.listObjectTeam({ role: 'rp', actorId: 'rp', objectId: 'o1' });
  assert.equal(team.items.length, 5, 'role не фильтрует');
});

test('getWorkspace: деактивированный аккаунт и аккаунт без объектов', async () => {
  const { api } = harness((s) => {
    s.people.find((p) => p.id === 'manager2').active = false;
    s.people.find((p) => p.id === 'w2').objects = [];
  });
  const inactive = await api.getWorkspace({ actorId: 'manager2', objectId: 'o1', page: 'profile' });
  assert.equal(inactive.account.active, false);
  assert.deepEqual(inactive.objects, []);
  assert.deepEqual(inactive.sections, []);
  assert.equal(inactive.objectPlaceholder, 'Нет доступных объектов');
  assert.deepEqual(inactive.screen, {
    screen: 'empty',
    title: 'Аккаунт деактивирован',
    hint: 'Выберите другой демо-вход.',
  });
  assert.equal(inactive.registryRole, null);
  assert.ok(Object.values(inactive.capabilities).every((v) => v === 'none'));
  await rejects(api.getProfile({ actorId: 'manager2' }), 'FORBIDDEN');
  const none = await api.getWorkspace({ actorId: 'w2', page: 'apartments' });
  assert.deepEqual(none.sections, []);
  assert.equal(none.defaultObjectId, null);
  assert.equal(none.screen.title, 'Нет доступных объектов');
  assert.deepEqual((await api.getWorkspace({ actorId: 'w2', page: 'profile' })).screen, {
    screen: 'profile',
  });
  const accounts = await api.listDemoAccounts();
  assert.ok(!accounts.items.some((a) => a.actorId === 'manager2'), 'только активные');
  assert.equal(
    accounts.items.find((a) => a.actorId === 'rp2').label,
    'РП и наладчик Демо · РП интегратора + Наладчик',
  );
  await rejects(api.getWorkspace({ actorId: 'nobody' }), 'AUTH_REQUIRED');
});

const actionsOf = (team) => Object.fromEntries(team.items.map((p) => [p.id, p.actions.join(',')]));

test('listObjectTeam: Администратор, РП, двойная роль, Инженер, застройщик', async () => {
  const { api } = harness();
  const admin = await api.listObjectTeam({ actorId: 'admin', objectId: 'o1' });
  assert.equal(admin.summary, 'Объект 1 · Пользователей в объекте: 9');
  // Свою строку убрать из объекта нельзя.
  assert.ok(
    admin.items.every(
      (p) =>
        p.actions.join() ===
        (p.id === 'admin' ? 'viewAccountRoles' : 'viewAccountRoles,revokeObjectAccess'),
    ),
  );
  await assert.rejects(
    api.revokeObjectAccess({
      actorId: 'admin',
      objectId: 'o1',
      personId: 'admin',
      expectedRevision: admin.revision,
    }),
    { code: 'FORBIDDEN' },
  );
  assert.deepEqual(admin.actions, ['openTeamEditor', 'openAllPeople']);
  assert.equal(admin.roleFilterOptions[1].label, 'Администратор');

  const rp = await api.listObjectTeam({ actorId: 'rp', objectId: 'o1' });
  assert.equal(rp.summary, 'Объект 1 · Пользователей в объекте: 5');
  assert.deepEqual(actionsOf(rp), {
    rp: 'viewAccountRoles',
    engineer: 'viewAccountRoles,revokeObjectAccess',
    w1: 'viewAccountRoles,revokeObjectAccess',
    w2: 'viewAccountRoles,revokeObjectAccess',
    rp2: 'viewAccountRoles',
  });
  assert.ok(!rp.roleFilterOptions.some((o) => o.id === 'admin'));
  // Р-111: РП интегратора собирает команду, но сотрудников не создаёт.
  assert.deepEqual(rp.manageableRoles, []);
  assert.deepEqual(
    actionsOf(await api.listObjectTeam({ actorId: 'rp2', objectId: 'o1' })),
    actionsOf(rp),
  );

  const eng = await api.listObjectTeam({ actorId: 'engineer', objectId: 'o1' });
  assert.ok(eng.items.every((p) => p.actions.join() === 'viewAccountRoles'));
  assert.deepEqual(eng.manageableRoles, []);

  const dev = await api.listObjectTeam({ actorId: 'dev', objectId: 'o1' });
  assert.equal(dev.summary, 'Объект 1 · Пользователей в объекте: 3');
  assert.deepEqual(actionsOf(dev), {
    dev: 'viewAccountRoles',
    manager: 'viewAccountRoles,revokeObjectAccess',
    manager2: 'viewAccountRoles,revokeObjectAccess',
  });
  const found = await api.listObjectTeam({
    actorId: 'dev',
    objectId: 'o1',
    q: ' МЕНЕДЖЕР демо 2 ',
  });
  assert.deepEqual(
    found.items.map((p) => p.id),
    ['manager2'],
  );
  assert.equal(found.summary, dev.summary, 'счётчики – по всей команде');
  const byRole = await api.listObjectTeam({ actorId: 'admin', objectId: 'o1', filterRole: 'tech' });
  assert.deepEqual(
    byRole.items.map((p) => p.id),
    ['w1', 'w2', 'rp2'],
  );

  await rejects(api.listObjectTeam({ actorId: 'w1', objectId: 'o1' }), 'FORBIDDEN');
  await rejects(api.listObjectTeam({ actorId: 'manager', objectId: 'o1' }), 'FORBIDDEN');
  const hotel = await api.listObjectTeam({ actorId: 'admin', objectId: 'o3' });
  assert.equal(hotel.summary, 'Отель 1 · Пользователей в объекте: 1');
});

test('getAccountRoles: только чтение и объекты в области видимости', async () => {
  const { api } = harness();
  const byEngineer = await api.getAccountRoles({
    actorId: 'engineer',
    objectId: 'o1',
    personId: 'rp',
  });
  assert.deepEqual(byEngineer.person.roleLabels, ['РП интегратора']);
  assert.deepEqual(byEngineer.objects, ['Объект 1', 'Объект 2']);
  const byDev = await api.getAccountRoles({ actorId: 'dev', objectId: 'o1', personId: 'manager' });
  assert.deepEqual(byDev.objects, ['Объект 1']);
});

test('getAccountRoles: запреты', async () => {
  const { api } = harness();
  await rejects(
    api.getAccountRoles({ actorId: 'rp', objectId: 'o1', personId: 'admin' }),
    'FORBIDDEN',
  );
  await rejects(
    api.getAccountRoles({ actorId: 'rp', objectId: 'o1', personId: 'dev' }),
    'FORBIDDEN',
  );
  await rejects(
    api.getAccountRoles({ actorId: 'w1', objectId: 'o1', personId: 'w1' }),
    'FORBIDDEN',
  );
  await rejects(
    api.getAccountRoles({ actorId: 'manager', objectId: 'o1', personId: 'manager' }),
    'FORBIDDEN',
  );
  const self = await api.getAccountRoles({ actorId: 'dev', objectId: 'o1', personId: 'dev' });
  assert.equal(self.person.email, 'dev@demo.invalid');
  const all = await api.getAccountRoles({ actorId: 'admin', objectId: 'o1', personId: 'admin' });
  assert.deepEqual(all.objects, ['Объект 1', 'Объект 2', 'Отель 1']);
});

test('revokeObjectAccess: права, ревизия, отзыв и ожидание безопасной точки', async () => {
  const h = harness();
  const { api } = h;
  const { revision } = await api.getWorkspace({ actorId: 'rp', objectId: 'o1' });
  await rejects(
    api.revokeObjectAccess({
      actorId: 'rp',
      objectId: 'o1',
      personId: 'rp2',
      expectedRevision: revision,
    }),
    'FORBIDDEN',
  );
  await rejects(
    api.revokeObjectAccess({
      actorId: 'engineer',
      objectId: 'o1',
      personId: 'w1',
      expectedRevision: revision,
    }),
    'FORBIDDEN',
  );
  await rejects(
    api.revokeObjectAccess({
      actorId: 'rp',
      objectId: 'o1',
      personId: 'w1',
      expectedRevision: revision - 1,
    }),
    'CONFLICT',
    messages.revisionConflict,
  );
  assert.equal(h.saves(), 0);
  const result = await api.revokeObjectAccess({
    actorId: 'rp',
    objectId: 'o1',
    personId: 'w1',
    expectedRevision: revision,
  });
  assert.equal(result.revision, revision + 1);
  assert.deepEqual(result.changedIds, ['w1']);
  assert.deepEqual(result.pendingApartmentIds, ['a3', 'a9', 'a11'], 'сборка и открытый сервис');
  const state = h.state();
  assert.deepEqual(state.people.find((p) => p.id === 'w1').objects, []);
  const a3 = state.rows.find((r) => r.id === 'a3');
  assert.equal(a3.needsReassignment, true);
  assert.equal(a3.worker, 'w1');
  assert.equal(a3.pauseReason, 'Прочее');
  const free = state.rows.find((r) => r.id === 'a2');
  assert.equal(free.worker, null);
  assert.equal(free.assignmentHistory.at(-1).reason, 'access-revoked');
  assert.equal(a3.paused, true);
  assert.equal(state.rows.find((r) => r.id === 'a5').pending, undefined, 'упакован – не трогаем');
  assert.equal(state.audit[0].text, 'Отозван доступ tech1@demo.invalid');
  const team = await api.listObjectTeam({ actorId: 'rp', objectId: 'o1' });
  assert.ok(!team.items.some((p) => p.id === 'w1'));
  await rejects(
    api.revokeObjectAccess({
      actorId: 'rp',
      objectId: 'o1',
      personId: 'w1',
      expectedRevision: result.revision,
    }),
    'FORBIDDEN',
    'Нет права на операцию',
  );
  const dev = await api.revokeObjectAccess({
    actorId: 'dev',
    objectId: 'o1',
    personId: 'manager',
    expectedRevision: result.revision,
  });
  assert.deepEqual(dev.pendingApartmentIds, []);
});

test('getObjectInfo/updateObjectInfo: только Администратор изменяет, проверки прототипа', async () => {
  const h = harness();
  const { api } = h;
  const info = await api.getObjectInfo({ actorId: 'engineer', objectId: 'o1' });
  assert.equal(info.editable, false);
  assert.deepEqual(info.object, {
    id: 'o1',
    name: 'Объект 1',
    type: 'apt',
    address: 'Демо-город, ул. Примерная, 1',
    customer: 'ООО «Демо-заказчик 1»',
    integrator: 'ООО «Демо-интегратор»',
  });
  for (const actorId of ['rp', 'w1', 'dev', 'manager'])
    assert.equal((await api.getObjectInfo({ actorId, objectId: 'o1' })).editable, false);
  const { revision } = await api.getObjectInfo({ actorId: 'admin', objectId: 'o1' });
  const base = { actorId: 'admin', objectId: 'o1', expectedRevision: revision };
  await rejects(
    api.updateObjectInfo({ ...base, actorId: 'rp', name: 'X', address: 'Y', customer: 'Z' }),
    'FORBIDDEN',
  );
  await rejects(
    api.updateObjectInfo({ ...base, name: ' ', address: 'Y', customer: 'Z' }),
    'VALIDATION',
    'Укажите наименование, адрес и заказчика',
  );
  await rejects(
    api.updateObjectInfo({ ...base, name: 'объект 2', address: 'Y', customer: 'Z' }),
    'CONFLICT',
    'Объект с таким наименованием уже есть',
  );
  const saved = await api.updateObjectInfo({
    ...base,
    name: ' Объект 1А ',
    address: 'Новый адрес',
    customer: 'ООО «Новый»',
  });
  assert.equal(saved.object.name, 'Объект 1А');
  assert.equal(h.state().audit[0].text, 'Изменены данные объекта Объект 1А');
  const same = await api.updateObjectInfo({
    ...base,
    expectedRevision: saved.revision,
    name: 'объект 1а',
    address: 'Новый адрес',
    customer: 'ООО «Новый»',
  });
  assert.equal(same.object.name, 'объект 1а', 'своё имя без учёта регистра – не дубль');
});

test('reserveObjectId/createObject: Администратор, тип, дубль, занятый идентификатор', async () => {
  const h = harness();
  const { api } = h;
  let { revision } = await api.getWorkspace({ actorId: 'admin' });
  await rejects(api.reserveObjectId({ actorId: 'rp', expectedRevision: revision }), 'FORBIDDEN');
  const reserved = await api.reserveObjectId({ actorId: 'admin', expectedRevision: revision });
  assert.equal(reserved.objectId, 'o101');
  const input = {
    actorId: 'admin',
    objectId: reserved.objectId,
    type: 'hotel',
    name: 'Отель 2',
    address: 'Адрес',
    customer: 'ООО «Гость»',
    expectedRevision: reserved.revision,
  };
  await rejects(
    api.createObject({ ...input, name: 'отель 1' }),
    'CONFLICT',
    messages.objectDuplicate,
  );
  await rejects(api.createObject({ ...input, objectId: 'o1' }), 'CONFLICT', messages.objectIdTaken);
  await rejects(
    api.createObject({ ...input, customer: '' }),
    'VALIDATION',
    messages.objectRequired,
  );
  const created = await api.createObject(input);
  assert.deepEqual(created.object, { id: 'o101', name: 'Отель 2', type: 'hotel' });
  assert.equal(created.page, 'hotel');
  const ws = await api.getWorkspace({ actorId: 'admin', objectId: 'o101' });
  assert.deepEqual(
    ws.sections.map((s) => s.id),
    ['hotel', 'users', 'info'],
  );
  const rp = await api.getWorkspace({ actorId: 'rp' });
  assert.ok(!rp.objects.some((o) => o.id === 'o101'), 'новый объект виден только Администратору');
  assert.equal(h.state().audit[0].text, 'Создан объект Отель 2');
  revision = created.revision;
  const second = await api.reserveObjectId({ actorId: 'admin', expectedRevision: revision });
  assert.equal(second.objectId, 'o102');
});

test('getProfile/updateClientContact: контакт только у менеджера, проверки прототипа', async () => {
  const h = harness();
  const { api } = h;
  const admin = await api.getProfile({ actorId: 'admin' });
  assert.equal(admin.clientContact, null);
  assert.deepEqual(admin.actions, ['openAllPeople']);
  assert.equal(admin.integration.serviceHome, 'DEMO-SERVICE-HOME');
  assert.ok(!JSON.stringify(admin).match(/token|secret/i), 'токены не отдаются');
  const profile = await api.getProfile({ actorId: 'manager' });
  assert.deepEqual(profile.clientContact, {
    name: '',
    phone: '+7 900 000-00-01',
    email: 'contact@demo.invalid',
    hours: 'Пн–Пт, 10:00–18:00',
  });
  const base = { actorId: 'manager', expectedRevision: profile.revision };
  await rejects(
    api.updateClientContact({ ...base, actorId: 'dev', phone: '+7 900 000-00-02' }),
    'FORBIDDEN',
  );
  await rejects(
    api.updateClientContact({ ...base, phone: '12345' }),
    'VALIDATION',
    messages.phoneInvalid,
  );
  await rejects(
    api.updateClientContact({ ...base, email: 'bad@x' }),
    'VALIDATION',
    messages.emailInvalid,
  );
  await rejects(api.updateClientContact({ ...base }), 'VALIDATION', messages.contactRequired);
  const saved = await api.updateClientContact({
    ...base,
    name: ' Ольга ',
    phone: '',
    email: 'help@demo.invalid',
    hours: '',
  });
  assert.deepEqual(saved.clientContact, {
    name: 'Ольга',
    phone: '',
    email: 'help@demo.invalid',
    hours: '',
  });
  assert.equal(h.state().audit[0].text, 'Обновлены контакты для жителей: Менеджер Демо');
});

test('контракт: каждая операция описана для Go-сервера', async () => {
  const { operations } = await import('./contract.ts');
  assert.equal(operations.length, Object.keys(usersObjectRoutes).length);
  for (const op of operations) {
    for (const field of ['tag', 'summary', 'roles', 'response', 'errors', 'rules'])
      assert.ok(op[field], `${op.operationId}.${field}`);
    assert.ok(op.path.startsWith('/api/cabinet/v1/'), op.path);
    assert.equal(op.method, 'POST');
  }
});
