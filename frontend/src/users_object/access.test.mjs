import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCESS_KEYS, ACCESS_MATRIX, ROLE_IDS, matrixLevel, roleLevel } from './access-matrix.ts';
import { usersObjectState } from './fixtures/seed.ts';
import {
  availableObjects,
  canAdd,
  canManage,
  canReadAccount,
  canSee,
  canSeePool,
  canUseRegistry,
  context,
  manageableRoles,
  resolveObjectId,
  screenFor,
  sections,
  teamCanEdit,
} from './rules.ts';

// Эталон – таблица ACCESS_MATRIX прототипа v8.12 (L13) с переопределением allpeople (L14).
// Порядок: admin | rp | engineer | tech | dev | manager.
const expected = `
info               W R R R R R
apartments         R R R R R R
registry           - - W - - -
assign_worker      W W W - - -
commissioning      R R R W R R
shipments          R W - - R -
templates          R R R - - -
template_draft     R R W - - -
template_published R R R - - -
template_manage    - - W - - -
template_assign    - - W - - -
service_list       R R R R R R
return_work        W W - - - -
service_create     W W - - W -
service_decide     W W - - W -
service_work       R R R W R R
invitations        - - - - W W
ready_snapshot     R R R R R R
object_users       W W R - W -
account_roles      W R R - R -
allpeople          W W - - W -
create_object      W - - - - -
profile            R R R R R R`;

const short = { недоступен: '-', чтение: 'R', изменение: 'W' };

test('ACCESS_MATRIX совпадает с таблицей прототипа', () => {
  const actual = ACCESS_KEYS.map(
    (key) => `${key.padEnd(18)} ${ROLE_IDS.map((r) => short[ACCESS_MATRIX[r][key]]).join(' ')}`,
  ).join('\n');
  assert.equal(`\n${actual}`, expected);
  assert.ok(Object.isFrozen(ACCESS_MATRIX.admin));
});

test('matrixLevel: максимум по ролям, неактивный и объектные ключи без доступа – 0', () => {
  assert.equal(roleLevel(['rp', 'tech'], 'commissioning'), 2);
  assert.equal(roleLevel(['rp', 'tech'], 'shipments'), 2);
  assert.equal(roleLevel(['rp', 'tech'], 'service_work'), 2);
  assert.equal(roleLevel(['tech'], 'unknown_key'), 0);
  const rp = { active: true, roles: ['rp'] };
  assert.equal(matrixLevel(rp, 'object_users', true), 2);
  assert.equal(matrixLevel(rp, 'object_users', false), 0);
  assert.equal(matrixLevel(rp, 'allpeople', false), 2, 'глобальный ключ');
  assert.equal(matrixLevel({ ...rp, active: false }, 'profile', true), 0);
});

const nav = (actor, objectId) =>
  sections(context(usersObjectState(), actor, objectId))
    .map((s) => s.label)
    .join(' | ');

test('меню разделов объекта по ролям (o1, квартиры)', () => {
  const full = 'Квартиры | Шаблоны | Отгрузки | Работы | Пользователи | Об объекте';
  assert.equal(nav('admin', 'o1'), full);
  assert.equal(nav('rp', 'o1'), full);
  assert.equal(nav('rp2', 'o1'), full, 'РП + Наладчик');
  assert.equal(nav('engineer', 'o1'), 'Квартиры | Шаблоны | Работы | Пользователи | Об объекте');
  assert.equal(nav('dev', 'o1'), 'Квартиры | Отгрузки | Работы | Пользователи | Об объекте');
  assert.equal(nav('w1', 'o1'), 'Квартиры | Об объекте');
  assert.equal(nav('w2', 'o1'), 'Квартиры | Об объекте');
  assert.equal(nav('manager', 'o1'), 'Квартиры | Об объекте');
  // Р-110: «Работы» не видны наладчику и менеджеру застройщика.
  for (const actor of ['w1', 'w2', 'manager'])
    assert.ok(!nav(actor, 'o1').split(' | ').includes('Работы'), actor);
  assert.equal(nav('admin', 'o3'), 'Помещения | Пользователи | Об объекте');
});

test('гостиничный объект без права на команду и пустое меню без объектов', () => {
  const state = usersObjectState();
  state.people.find((p) => p.id === 'w1').objects.push('o3');
  const ctx = context(state, 'w1', 'o3');
  assert.deepEqual(
    sections(ctx).map((s) => s.id),
    ['hotel', 'info'],
  );
  assert.deepEqual(screenFor(ctx, 'apartments'), { screen: 'hotel' });
  assert.deepEqual(screenFor(ctx, 'info'), { screen: 'info' });
  state.people.find((p) => p.id === 'w2').objects = [];
  const none = context(state, 'w2', '');
  assert.deepEqual(sections(none), []);
  assert.deepEqual(screenFor(none, 'apartments'), {
    screen: 'empty',
    title: 'Нет доступных объектов',
    hint: 'Обратитесь к Администратору.',
  });
  assert.deepEqual(screenFor(none, 'profile'), { screen: 'profile' });
});

test('доступные объекты и выбор объекта при смене входа', () => {
  const state = usersObjectState();
  const ids = (actor) => availableObjects(context(state, actor)).map((o) => o.id);
  assert.deepEqual(ids('admin'), ['o1', 'o2', 'o3']);
  assert.deepEqual(ids('rp'), ['o1', 'o2']);
  assert.deepEqual(ids('engineer'), ['o1', 'o2']);
  for (const actor of ['w1', 'w2', 'dev', 'manager', 'manager2', 'rp2'])
    assert.deepEqual(ids(actor), ['o1']);
  assert.equal(resolveObjectId(context(state, 'rp'), 'o2'), 'o2');
  assert.equal(resolveObjectId(context(state, 'w1'), 'o3'), 'o1');
  state.people.find((p) => p.id === 'rp').active = false;
  const inactive = context(state, 'rp', 'o1');
  assert.deepEqual(availableObjects(inactive), []);
  assert.equal(resolveObjectId(inactive, 'o1'), '');
  assert.equal(screenFor(inactive, 'profile').title, 'Аккаунт деактивирован');
  assert.equal(canUseRegistry(inactive), false);
});

const person = (state, id) => state.people.find((p) => p.id === id);
const visible = (actor, objectId, fn) => {
  const state = usersObjectState();
  const ctx = context(state, actor, objectId);
  return state.people.filter((p) => fn(ctx, p)).map((p) => p.id);
};

test('canSee/canAdd/canManage: Администратор, РП, Инженер, РП застройщика, двойная роль', () => {
  const all = ['admin', 'rp', 'engineer', 'w1', 'dev', 'manager', 'manager2', 'rp2', 'w2'];
  assert.deepEqual(visible('admin', 'o1', canSee).sort(), [...all].sort());
  assert.deepEqual(visible('rp', 'o1', canSee), ['rp', 'engineer', 'w1', 'w2', 'rp2']);
  assert.deepEqual(visible('engineer', 'o1', canSee), ['rp', 'engineer', 'w1', 'w2', 'rp2']);
  assert.deepEqual(visible('w1', 'o1', canSee), ['w1']);
  assert.deepEqual(visible('dev', 'o1', canSee), ['dev', 'manager', 'manager2']);
  assert.deepEqual(visible('manager', 'o1', canSee), ['manager']);
  assert.deepEqual(visible('rp2', 'o1', canSee), ['rp', 'engineer', 'w1', 'w2', 'rp2']);

  assert.deepEqual(visible('admin', 'o1', canAdd), [
    'admin',
    'rp',
    'engineer',
    'w1',
    'w2',
    'dev',
    'rp2',
  ]);
  assert.deepEqual(visible('rp', 'o1', canAdd), ['rp', 'engineer', 'w1', 'w2', 'rp2']);
  assert.deepEqual(visible('engineer', 'o1', canAdd), []);
  assert.deepEqual(visible('dev', 'o1', canAdd), ['manager', 'manager2']);

  assert.equal(visible('admin', 'o1', canManage).length, 9);
  assert.deepEqual(visible('rp', 'o1', canManage), ['engineer', 'w1', 'w2']);
  assert.deepEqual(visible('rp2', 'o1', canManage), ['engineer', 'w1', 'w2']);
  assert.deepEqual(visible('dev', 'o1', canManage), ['manager', 'manager2']);
  assert.deepEqual(visible('w1', 'o1', canManage), []);
  assert.deepEqual(visible('manager', 'o1', canManage), []);
});

test('manageableRoles и пул состава команды', () => {
  const state = usersObjectState();
  const roles = (actor) => manageableRoles(context(state, actor, 'o1'));
  assert.deepEqual(roles('admin'), ['rp', 'engineer', 'tech', 'dev']);
  assert.deepEqual(roles('rp'), ['rp', 'engineer', 'tech']);
  assert.deepEqual(roles('rp2'), ['rp', 'engineer', 'tech']);
  assert.deepEqual(roles('dev'), ['manager']);
  for (const actor of ['engineer', 'w1', 'manager']) assert.deepEqual(roles(actor), []);
  assert.deepEqual(visible('engineer', 'o1', canSeePool), [], 'пул только у rp/dev/admin');
  const ctx = context(state, 'rp', 'o1');
  assert.equal(teamCanEdit(ctx, person(state, 'w1'), true), true);
  assert.equal(teamCanEdit(ctx, person(state, 'rp2'), true), false, 'РП не убирает РП');
  assert.equal(teamCanEdit(ctx, person(state, 'rp2'), false), true, 'но может добавить');
  assert.equal(teamCanEdit(ctx, person(state, 'dev'), false), false);
  const adm = context(state, 'admin', 'o1');
  assert.equal(teamCanEdit(adm, person(state, 'admin'), false), false);
  assert.equal(teamCanEdit(adm, person(state, 'manager'), false), false);
  assert.equal(teamCanEdit(adm, person(state, 'manager'), true), true);
});

test('canReadAccount и «Все сотрудники»', () => {
  assert.deepEqual(visible('engineer', 'o1', canReadAccount), [
    'rp',
    'engineer',
    'w1',
    'w2',
    'rp2',
  ]);
  assert.deepEqual(visible('engineer', 'o2', canReadAccount), ['rp', 'engineer']);
  assert.deepEqual(visible('w1', 'o1', canReadAccount), []);
  assert.deepEqual(visible('manager', 'o1', canReadAccount), []);
  assert.deepEqual(visible('dev', 'o1', canReadAccount), ['dev', 'manager', 'manager2']);
  const state = usersObjectState();
  const reg = (actor, objectId) => canUseRegistry(context(state, actor, objectId));
  assert.equal(reg('admin', ''), true);
  assert.equal(reg('rp', 'o1'), true);
  assert.equal(reg('rp', 'o3'), false, 'нет доступа к объекту');
  assert.equal(reg('rp2', 'o1'), true);
  assert.equal(reg('dev', 'o1'), true);
  for (const actor of ['engineer', 'w1', 'manager']) assert.equal(reg(actor, 'o1'), false);
});
