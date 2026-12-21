// «Все сотрудники» и «Состав команды»: правила прототипа v8.12 на эмуляторе API ЛК.
// Самодостаточно: только модули области и общее состояние эмулятора.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../api/demo.ts';
import { initialRegistryState } from '../demo/initial-state.ts';
import { createUsersObjectMethods, ensureUsersObjectState } from './methods.ts';
import { teamMessages, teamUi } from './team-texts.ts';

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
    assert.ok(error instanceof ApiError, String(error));
    assert.equal(error.code, code);
    if (message) assert.equal(error.message, message);
    return true;
  });

const as = (actorId, extra = {}) => ({ actorId, objectId: 'o1', ...extra });
const ids = (items) => items.map((item) => item.id);

test('смешанные роли разных сторон не дают доступ к реестру и командам даже при прямом вызове', async () => {
  for (const roles of [
    ['admin', 'rp'],
    ['rp', 'admin'],
    ['manager', 'rp'],
  ]) {
    const h = harness((s) => {
      s.people.find((p) => p.id === 'admin').roles = roles;
    });
    const before = h.state().revision;
    await rejects(h.api.listEmployees(as('admin')), 'FORBIDDEN');
    await rejects(
      h.api.deactivateEmployee(as('admin', { personId: 'w1', expectedRevision: before })),
      'FORBIDDEN',
    );
    assert.equal(h.saves(), 0);
    assert.equal(
      (await h.api.getWorkspace(as('admin'))).profileMenu.some((x) => x.id === 'allpeople'),
      false,
    );
  }
});

test('listEmployees: пул по стороне, заголовок, действия Администратора', async () => {
  const { api } = harness();
  const admin = await api.listEmployees(as('admin'));
  // Р-137: Администратор видит свою сторону и РП интегратора, ведёт менеджеров и РП.
  assert.equal(admin.subtitle, 'Всего сотрудников: 5');
  assert.deepEqual(admin.actions, ['createEmployee']);
  assert.deepEqual(ids(admin.items), ['admin', 'rp', 'manager', 'manager2', 'rp2']);
  const self = admin.items.find((p) => p.id === 'admin');
  assert.equal(self.allObjects, true);
  assert.equal(self.selectable, false);
  assert.deepEqual(self.actions, ['viewAccountRoles']);
  const editable = ['editEmployee', 'editEmployeeAccess', 'deactivateEmployee'];
  for (const id of ['rp', 'manager', 'manager2', 'rp2']) {
    const item = admin.items.find((p) => p.id === id);
    assert.deepEqual(item.actions, editable, id);
    assert.equal(item.selectable, true, id);
  }
  assert.deepEqual(
    admin.roleFilterOptions.map((o) => o.id),
    ['', 'admin', 'manager', 'rp'],
  );

  // РП интегратора ведёт команду интегратора, кроме себя; Администратора и менеджеров не видит.
  const rp = await api.listEmployees(as('rp'));
  assert.equal(rp.subtitle, 'Всего сотрудников: 5');
  assert.deepEqual(rp.actions, ['createEmployee']);
  assert.deepEqual(ids(rp.items), ['rp', 'engineer', 'w1', 'w2', 'rp2']);
  assert.deepEqual(rp.items.find((p) => p.id === 'rp').actions, ['viewAccountRoles']);
  const w1 = rp.items.find((p) => p.id === 'w1');
  assert.deepEqual(w1.actions, editable);
  assert.deepEqual(w1.objects, ['Объект 1']);
  assert.equal(w1.selectable, true);
  assert.deepEqual(rp.items.find((p) => p.id === 'rp2').actions, editable);
  assert.deepEqual(
    rp.roleFilterOptions.map((o) => o.id),
    ['', 'rp', 'engineer', 'tech'],
  );

  const tech = await api.listEmployees(as('w1')).catch((e) => e);
  assert.equal(tech.code, 'FORBIDDEN');
  assert.equal(tech.message, 'Реестр доступен администратору и РП интегратора.');
  for (const actorId of ['engineer', 'manager'])
    await rejects(api.listEmployees(as(actorId)), 'FORBIDDEN');
  // РП без доступа к объекту – запрет (canUseRegistry требует access()).
  await rejects(api.listEmployees(as('rp', { objectId: 'o3' })), 'FORBIDDEN');
});

test('listEmployees: фильтры поиска, роли и активности', async () => {
  const { api } = harness((s) => {
    s.people.find((p) => p.id === 'w2').active = false;
  });
  const q = await api.listEmployees(as('rp', { q: 'НАЛАДЧИК' }));
  assert.deepEqual(ids(q.items), ['w1', 'rp2']);
  const role = await api.listEmployees(as('admin', { filterRole: 'rp' }));
  assert.deepEqual(ids(role.items), ['rp', 'rp2']);
  const inactive = await api.listEmployees(as('rp', { state: 'inactive' }));
  assert.deepEqual(ids(inactive.items), ['w2']);
  assert.deepEqual(inactive.items[0].actions, [
    'editEmployee',
    'editEmployeeAccess',
    'restoreEmployee',
  ]);
  const all = await api.listEmployees(as('rp', { state: 'all' }));
  assert.equal(all.items.length, 5);
});

test('createEmployee: проверки прототипа, дубль, роли стороны, без объектов', async () => {
  const h = harness();
  const { api } = h;
  const base = {
    givenName: 'Учебный',
    surname: 'Наладчик',
    email: ['new', 'example.invalid'].join('@'),
  };
  const storedEmail = (id) => h.state().people.find((p) => p.id === id).email;
  const rev = h.state().revision;
  await rejects(
    api.createEmployee(as('rp', { ...base, accountRoles: [], expectedRevision: rev })),
    'VALIDATION',
    teamMessages.employeeRequired,
  );
  await rejects(
    api.createEmployee(
      as('rp', { ...base, email: 'bad', accountRoles: ['tech'], expectedRevision: rev }),
    ),
    'VALIDATION',
    teamMessages.employeeRequired,
  );
  await rejects(
    api.createEmployee(as('rp', { ...base, accountRoles: ['manager'], expectedRevision: rev })),
    'VALIDATION',
    teamMessages.roleUnavailable,
  );
  // Р-137: Администратор заводит менеджеров и РП интегратора, наладчиков – нет.
  await rejects(
    api.createEmployee(as('admin', { ...base, accountRoles: ['tech'], expectedRevision: rev })),
    'VALIDATION',
    teamMessages.roleUnavailable,
  );
  await rejects(
    api.createEmployee(
      as('admin', { ...base, accountRoles: ['manager', 'rp'], expectedRevision: rev }),
    ),
    'VALIDATION',
    teamMessages.mixedSides,
  );
  const dup = await api
    .createEmployee(
      as('rp', {
        ...base,
        email: storedEmail('w1').toUpperCase(),
        accountRoles: ['tech'],
        expectedRevision: rev,
      }),
    )
    .catch((e) => e);
  assert.equal(dup.code, 'CONFLICT');
  assert.equal(dup.message, teamUi.duplicateTitle);
  assert.deepEqual(dup.details, {
    reason: 'employeeExists',
    name: 'Наладчик 1',
    email: storedEmail('w1'),
    active: true,
    hint: teamUi.duplicateActive,
  });
  // Дубль вне пула актора не раскрывается.
  await rejects(
    api.createEmployee(
      as('rp', {
        ...base,
        email: storedEmail('manager'),
        accountRoles: ['tech'],
        expectedRevision: rev,
      }),
    ),
    'CONFLICT',
    teamMessages.emailTakenHidden,
  );
  assert.equal(h.saves(), 0, 'отказы ничего не записывают');
  await rejects(
    api.createEmployee(as('w1', { ...base, accountRoles: ['tech'], expectedRevision: rev })),
    'FORBIDDEN',
  );
  await rejects(
    api.createEmployee(as('rp', { ...base, accountRoles: ['tech'], expectedRevision: rev - 1 })),
    'CONFLICT',
  );
  const ok = await api.createEmployee(
    as('rp', {
      ...base,
      email: ' ' + base.email.toUpperCase() + ' ',
      accountRoles: ['tech'],
      expectedRevision: rev,
    }),
  );
  assert.equal(ok.employee.name, base.givenName + ' ' + base.surname);
  assert.equal(ok.employee.email, base.email);
  assert.deepEqual(ok.employee.objects, []);
  const stored = h.state().people.find((p) => p.id === ok.employee.id);
  assert.equal(stored.creator, 'rp');
  assert.deepEqual(stored.objects, []);
  assert.equal(h.state().audit[0].text, 'Создан сотрудник в реестре ' + base.email);
});

test('updateEmployee / getEmployeeForm: РП ведёт интегратора, Администратор – свою сторону и РП', async () => {
  const h = harness((s) => {
    const a3 = s.rows.find((r) => r.id === 'a3');
    assert.equal(a3.worker, 'w1');
  });
  const { api } = h;
  await rejects(api.getEmployeeForm(as('admin', { personId: 'w1' })), 'FORBIDDEN');
  await rejects(api.getEmployeeForm(as('admin', { personId: 'admin' })), 'FORBIDDEN');
  await rejects(api.getEmployeeForm(as('rp', { personId: 'manager' })), 'FORBIDDEN');
  await rejects(api.getEmployeeForm(as('rp', { personId: 'rp' })), 'FORBIDDEN');
  const create = await api.getEmployeeForm(as('admin'));
  assert.equal(create.title, 'Создание сотрудника');
  assert.deepEqual(
    create.roleOptions.map((o) => [o.id, o.enabled]),
    [
      ['manager', true],
      ['rp', true],
    ],
  );
  const byRp = await api.getEmployeeForm(as('rp'));
  assert.deepEqual(
    byRp.roleOptions.map((o) => o.id),
    ['rp', 'engineer', 'tech'],
  );
  assert.equal(
    (await api.getEmployeeForm(as('admin', { personId: 'manager' }))).givenName,
    'Менеджер',
  );
  const form = await api.getEmployeeForm(as('rp', { personId: 'w1' }));
  assert.equal(form.title, 'Редактирование сотрудника');
  assert.equal(form.givenName, 'Наладчик');
  assert.equal(form.surname, '1');
  const input = {
    personId: 'w1',
    stamp: form.stamp,
    givenName: 'Наладчик',
    surname: 'Первый',
    email: form.email,
    accountRoles: ['engineer'],
  };
  await rejects(
    api.updateEmployee(as('rp', { ...input, stamp: 'old', expectedRevision: h.state().revision })),
    'CONFLICT',
    teamMessages.employeeChanged,
  );
  await rejects(
    api.updateEmployee(as('admin', { ...input, expectedRevision: h.state().revision })),
    'FORBIDDEN',
  );
  const res = await api.updateEmployee(
    as('rp', { ...input, expectedRevision: h.state().revision }),
  );
  assert.equal(res.employee.name, 'Наладчик Первый');
  assert.deepEqual(res.pendingApartmentIds, ['a3', 'a9', 'a11']);
  const a3 = h.state().rows.find((r) => r.id === 'a3');
  assert.equal(a3.needsReassignment, true);
  assert.equal(a3.paused, true);
});

test('getEmployeeAccess / updateEmployeeAccess: роли и объекты, «Проверьте роли», markPending', async () => {
  const h = harness();
  const { api } = h;
  await rejects(api.getEmployeeAccess(as('admin', { personId: 'w1' })), 'FORBIDDEN');
  await rejects(api.getEmployeeAccess(as('rp', { personId: 'manager' })), 'FORBIDDEN');
  const adminView = await api.getEmployeeAccess(as('admin', { personId: 'admin' }));
  assert.equal(adminView.isAdmin, true);
  assert.deepEqual(adminView.roleOptions, []);
  const view = await api.getEmployeeAccess(as('admin', { personId: 'manager' }));
  assert.equal(view.title, 'Роли и доступы: Менеджер Демо');
  const manager = view.roleOptions.find((o) => o.id === 'manager');
  assert.deepEqual([manager.checked, manager.enabled], [true, true]);
  assert.deepEqual(
    view.roleOptions.map((o) => o.id),
    ['manager', 'rp'],
  );
  // У РП + Наладчик Администратор меняет только РП; роль наладчика ведёт РП интегратора.
  const mixed = await api.getEmployeeAccess(as('admin', { personId: 'rp2' }));
  const tech = mixed.roleOptions.find((o) => o.id === 'tech');
  assert.deepEqual(
    [tech.checked, tech.enabled, tech.hint],
    [true, false, 'назначает РП интегратора'],
  );
  assert.deepEqual(
    view.objectOptions.map((o) => [o.id, o.checked]),
    [
      ['o1', true],
      ['o2', false],
      ['o3', false],
    ],
  );
  const w1 = await api.getEmployeeAccess(as('rp', { personId: 'w1' }));
  const rev = () => h.state().revision;
  for (const accountRoles of [[], ['tech', 'manager'], ['manager']])
    await rejects(
      api.updateEmployeeAccess(
        as('rp', {
          personId: 'w1',
          signature: w1.signature,
          accountRoles,
          accessObjectIds: ['o1'],
          expectedRevision: rev(),
        }),
      ),
      'VALIDATION',
      teamMessages.checkRoles,
    );
  await rejects(
    api.updateEmployeeAccess(
      as('rp', {
        personId: 'w1',
        signature: 'stale',
        accountRoles: ['tech'],
        accessObjectIds: [],
        expectedRevision: rev(),
      }),
    ),
    'CONFLICT',
  );
  const res = await api.updateEmployeeAccess(
    as('rp', {
      personId: 'w1',
      signature: w1.signature,
      accountRoles: ['tech'],
      accessObjectIds: ['o2'],
      expectedRevision: rev(),
    }),
  );
  assert.deepEqual(res.pendingApartmentIds, ['a3', 'a9', 'a11']);
  assert.deepEqual(h.state().people.find((p) => p.id === 'w1').objects, ['o2']);
  assert.equal(
    h.state().audit[0].text,
    'Изменены права ' + h.state().people.find((p) => p.id === 'w1').email,
  );
});

test('deactivateEmployee / restoreEmployee: в пределах своей области, объекты не возвращаются', async () => {
  const h = harness();
  const { api } = h;
  const rev = () => h.state().revision;
  await rejects(
    api.deactivateEmployee(as('admin', { personId: 'w1', expectedRevision: rev() })),
    'FORBIDDEN',
  );
  await rejects(
    api.deactivateEmployee(as('rp', { personId: 'manager', expectedRevision: rev() })),
    'FORBIDDEN',
  );
  await rejects(
    api.deactivateEmployee(as('admin', { personId: 'admin', expectedRevision: rev() })),
    'FORBIDDEN',
  );
  const off = await api.deactivateEmployee(as('rp', { personId: 'w1', expectedRevision: rev() }));
  assert.deepEqual(off.pendingApartmentIds, ['a3', 'a9', 'a11']);
  const w1 = h.state().people.find((p) => p.id === 'w1');
  assert.equal(w1.active, false);
  assert.deepEqual(w1.objects, []);
  // Деактивированный аккаунт теряет доступ ко всем операциям.
  await rejects(api.getProfile({ actorId: 'w1' }), 'FORBIDDEN');
  await rejects(
    api.deactivateEmployee(as('rp', { personId: 'w1', expectedRevision: rev() })),
    'FORBIDDEN',
  );
  await rejects(
    api.restoreEmployee(
      as('rp', { personId: 'w1', accessObjectIds: ['o9'], expectedRevision: rev() }),
    ),
    'VALIDATION',
  );
  const on = await api.restoreEmployee(
    as('rp', { personId: 'w1', accessObjectIds: ['o2'], expectedRevision: rev() }),
  );
  assert.equal(on.employee.active, true);
  assert.deepEqual(h.state().people.find((p) => p.id === 'w1').objects, ['o2']);
});

test('grantObjectAccess: добавление выбранных, устаревший выбор не применяется частично', async () => {
  const h = harness();
  const { api } = h;
  const rev = () => h.state().revision;
  await rejects(
    api.grantObjectAccess(
      as('rp', { personIds: ['w1'], accessObjectIds: [], expectedRevision: rev() }),
    ),
    'VALIDATION',
    teamMessages.chooseObjects,
  );
  await rejects(
    api.grantObjectAccess(
      as('rp', { personIds: ['w1'], accessObjectIds: ['o3'], expectedRevision: rev() }),
    ),
    'VALIDATION',
    teamMessages.chooseObjects,
  );
  // РП (rp) не может выбрать другого РП? canAdd разрешает РП стороны интегратора.
  await rejects(
    api.grantObjectAccess(
      as('rp', { personIds: ['w1', 'manager'], accessObjectIds: ['o2'], expectedRevision: rev() }),
    ),
    'CONFLICT',
    teamMessages.rosterChanged,
  );
  assert.deepEqual(h.state().people.find((p) => p.id === 'w1').objects, ['o1'], 'без частичного');
  const ok = await api.grantObjectAccess(
    as('rp', { personIds: ['w1', 'w2'], accessObjectIds: ['o2'], expectedRevision: rev() }),
  );
  assert.deepEqual(ok.changedIds, ['w1', 'w2']);
  assert.deepEqual(h.state().people.find((p) => p.id === 'w2').objects, ['o1', 'o2']);
});

test('состав команды: черновик, предпросмотр, применение, конфликт без частичного применения', async () => {
  const h = harness();
  const { api } = h;
  await rejects(api.getTeamDraft(as('engineer')), 'FORBIDDEN');
  await rejects(api.getTeamDraft(as('manager')), 'FORBIDDEN');
  const draft = await api.getTeamDraft(as('rp'));
  assert.equal(draft.title, 'Состав команды · Объект 1');
  const row = (id) => draft.items.find((p) => p.id === id);
  // РП не убирает другого РП (canManage), но видит его в пуле.
  assert.equal(row('rp2').editable, false);
  assert.equal(row('w1').editable, true);
  await rejects(api.previewTeamChanges(as('rp', { changes: [] })), 'VALIDATION', 'Нет изменений');
  const changes = [
    { personId: 'w1', include: false, signature: row('w1').signature },
    { personId: 'w2', include: false, signature: row('w2').signature },
  ];
  const preview = await api.previewTeamChanges(as('rp', { changes }));
  assert.deepEqual(
    preview.rows.map((r) => [r.name, r.change]),
    [
      ['Наладчик 1', 'Убрать из объекта'],
      ['Наладчик 2', 'Убрать из объекта'],
    ],
  );
  assert.deepEqual(
    preview.activeWork.map((w) => [w.number, w.worker]),
    [
      ['201', 'Наладчик 1'],
      ['202', 'Наладчик 2'],
      ['402', 'Наладчик 2'],
      // Р-131: начатый сервис 501 (на паузе) – работа наладчика.
      ['501', 'Наладчик 1'],
      ['503', 'Наладчик 1'],
    ],
  );
  // Нередактируемая строка в изменениях – конфликт.
  await rejects(
    api.applyTeamChanges(
      as('rp', { changes: [{ personId: 'rp2', include: false, signature: row('rp2').signature }] }),
    ),
    'CONFLICT',
  );
  // Параллельно второй РП меняет w2: отпечаток расходится – не применяется ни одна строка.
  const w2 = await api.getEmployeeAccess(as('rp2', { personId: 'w2' }));
  await api.updateEmployeeAccess(
    as('rp2', {
      personId: 'w2',
      signature: w2.signature,
      accountRoles: ['tech', 'engineer'],
      accessObjectIds: ['o1'],
      expectedRevision: h.state().revision,
    }),
  );
  const before = structuredClone(h.state());
  const saves = h.saves();
  const conflict = await api.applyTeamChanges(as('rp', { changes })).catch((e) => e);
  assert.equal(conflict.code, 'CONFLICT');
  assert.equal(conflict.message, teamMessages.teamChanged);
  assert.deepEqual(conflict.details, { reason: 'teamChanged', title: 'Состав команды изменился' });
  assert.equal(h.saves(), saves);
  assert.deepEqual(h.state(), before, 'w1 не убран: частичного применения нет');
  // Несвязанное изменение (общая ревизия выросла) не мешает: сверяются отпечатки.
  const ok = await api.applyTeamChanges(as('rp', { changes: changes.slice(0, 1) }));
  assert.deepEqual(ok.changedIds, ['w1']);
  assert.deepEqual(ok.pendingApartmentIds, ['a3', 'a9', 'a11']);
  assert.ok(
    !h
      .state()
      .people.find((p) => p.id === 'w1')
      .objects.includes('o1'),
  );
  assert.equal(h.state().audit[0].text, 'Состав команды Объект 1: убран Наладчик 1');
  // Повтор с тем же отпечатком – уже конфликт.
  await rejects(api.applyTeamChanges(as('rp', { changes: changes.slice(0, 1) })), 'CONFLICT');
});

test('состав команды: Администратор управляет менеджерами и РП, добавление возвращает в команду', async () => {
  const h = harness();
  const { api } = h;
  const draft = await api.getTeamDraft(as('admin'));
  assert.deepEqual(ids(draft.items), ['admin', 'rp', 'manager', 'manager2', 'rp2']);
  assert.equal(draft.items.find((p) => p.id === 'admin').editable, false);
  const m2 = draft.items.find((p) => p.id === 'manager2');
  await api.applyTeamChanges(
    as('admin', { changes: [{ personId: 'manager2', include: false, signature: m2.signature }] }),
  );
  const again = await api.getTeamDraft(as('admin'));
  const back = again.items.find((p) => p.id === 'manager2');
  assert.equal(back.initial, false);
  assert.equal(back.editable, true);
  await api.applyTeamChanges(
    as('admin', { changes: [{ personId: 'manager2', include: true, signature: back.signature }] }),
  );
  assert.ok(
    h
      .state()
      .people.find((p) => p.id === 'manager2')
      .objects.includes('o1'),
  );
});

test('меню профиля и кнопки: «Все сотрудники» только при canUseRegistry', async () => {
  const { api } = harness();
  for (const [actorId, expected] of [
    ['admin', true],
    ['rp', true],
    ['rp2', true],
    ['engineer', false],
    ['w1', false],
    ['manager', false],
  ]) {
    const ws = await api.getWorkspace({ actorId, objectId: 'o1' });
    assert.equal(
      ws.profileMenu.some((item) => item.id === 'allpeople'),
      expected,
      actorId,
    );
    const profile = await api.getProfile({ actorId, objectId: 'o1' });
    assert.equal(profile.actions.includes('openAllPeople'), expected, actorId);
  }
  const team = await api.listObjectTeam(as('engineer'));
  assert.deepEqual(team.actions, []);
  const rpTeam = await api.listObjectTeam(as('rp'));
  assert.deepEqual(rpTeam.actions, ['openTeamEditor', 'openAllPeople']);
});
