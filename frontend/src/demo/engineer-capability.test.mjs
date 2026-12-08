// v8.12 allow('engineer') = access() && me().roles.includes('engineer'): право инженера даёт любая
// из ролей учётной записи (порядок и основная роль не важны), admin его не наследует, объектная
// область не расширяется, смешанная со стороной застройщика запись — fail closed. Роли и право
// берутся только из учётной записи сессии, не из тела запроса.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApplicationApi } from './application-api.mjs';
import { initialRegistryState } from './initial-state.mjs';
import { ensureUsersObjectState } from '../users_object/methods.mjs';
import {
  allowEngineer,
  effectiveRoles,
  engineerCapable,
  workerAssignCapable,
} from '../users_object/rules.mjs';

const KEY = 'smarthome-sdds-registry-v1';

function memory() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
}

/** Демо-вход «engineer» с заданными ролями и объектами (как запись старого хранилища). */
async function login(roles, { objects = ['o1', 'o2'], active = true } = {}) {
  const storage = memory();
  const state = ensureUsersObjectState(initialRegistryState());
  Object.assign(
    state.people.find((person) => person.id === 'engineer'),
    { roles, objects, active },
  );
  storage.setItem(KEY, JSON.stringify(state));
  const api = createDemoApplicationApi(storage);
  const workspace = active ? await api.getWorkspace({ objectId: 'o1' }) : null;
  return { api, role: workspace?.role, storage };
}

const ENGINEER_ROLE_SETS = [
  ['engineer'],
  ['admin', 'engineer'],
  ['engineer', 'admin'],
  ['rp', 'engineer'],
  ['engineer', 'rp'],
  ['engineer', 'tech'],
  ['rp', 'engineer', 'tech'],
];
const DENIED_ROLE_SETS = [['admin'], ['rp'], ['rp', 'tech'], ['tech']];
const MIXED_SIDE_SETS = [
  ['dev', 'engineer'],
  ['engineer', 'dev'],
  ['manager', 'engineer'],
  ['admin', 'engineer', 'manager'],
];

const code = (expected) => (error) => error?.code === expected;
const notForbidden = (error) => error?.code !== 'FORBIDDEN';

test('правило: engineerCapable/workerAssignCapable/effectiveRoles по всем ролям', () => {
  for (const roles of ENGINEER_ROLE_SETS) {
    assert.equal(engineerCapable({ roles }), true, roles.join('+'));
    assert.equal(engineerCapable({ roles: [...roles].reverse() }), true, 'порядок не важен');
    assert.equal(workerAssignCapable({ roles }), true, roles.join('+'));
  }
  for (const roles of DENIED_ROLE_SETS) assert.equal(engineerCapable({ roles }), false);
  for (const roles of MIXED_SIDE_SETS) {
    assert.equal(engineerCapable({ roles }), false, roles.join('+'));
    assert.equal(workerAssignCapable({ roles }), false, roles.join('+'));
    assert.ok(effectiveRoles(roles).every((role) => ['dev', 'manager'].includes(role)));
  }
  assert.equal(workerAssignCapable({ roles: ['admin'] }), true);
  assert.equal(workerAssignCapable({ roles: ['tech'] }), false);
  // Роли из учётной записи главнее роли операции; без roles — прежнее правило по role.
  assert.equal(engineerCapable({ role: 'engineer', roles: ['admin'] }), false);
  assert.equal(engineerCapable({ role: 'engineer' }), true);
  assert.equal(engineerCapable({ role: 'admin' }), false);
});

test('allowEngineer: активный аккаунт и доступный объект обязательны', () => {
  const state = ensureUsersObjectState(initialRegistryState());
  const me = { id: 'x', roles: ['admin', 'engineer'], objects: [], active: true };
  // admin видит все объекты (objects()), поэтому access() есть и без списка объектов.
  assert.equal(allowEngineer({ state, me, objectId: 'o2' }), true);
  const engineer = { id: 'y', roles: ['rp', 'engineer'], objects: ['o1'], active: true };
  assert.equal(allowEngineer({ state, me: engineer, objectId: 'o1' }), true);
  assert.equal(allowEngineer({ state, me: engineer, objectId: 'o2' }), false);
  assert.equal(allowEngineer({ state, me: { ...engineer, active: false }, objectId: 'o1' }), false);
  assert.equal(allowEngineer({ state, me: engineer, objectId: '' }), false);
});

test('реестр: права инженера для любых сочетаний ролей, не по основной роли', async () => {
  for (const roles of ENGINEER_ROLE_SETS) {
    const { api, role } = await login(roles);
    const registry = await api.getRegistry({ objectId: 'o1' });
    const permissions = registry.capabilities[role];
    assert.deepEqual(
      [
        permissions.template,
        permissions.worker,
        permissions.versionDecision,
        permissions.apartments,
      ],
      [true, true, true, true],
      roles.join('+'),
    );
    const preview = await api.previewAssignment({ objectId: 'o1', kind: 'template', ids: ['a1'] });
    assert.equal(preview.kind, 'template');
    // Решение по версии: право есть, отказ возможен только по данным, не FORBIDDEN.
    await assert.rejects(
      api.previewTemplateVersionDecision({
        objectId: 'o1',
        rowId: 'a1',
        targetId: 't1',
        choice: 'apply',
        expectedRevision: registry.revision,
      }),
      notForbidden,
    );
  }
});

test('реестр: без роли инженера и для смешанной стороны — только чтение и отказ', async () => {
  for (const roles of [...DENIED_ROLE_SETS, ...MIXED_SIDE_SETS]) {
    const { api, role } = await login(roles);
    const mixed = MIXED_SIDE_SETS.includes(roles);
    const registry = await api.getRegistry({ objectId: 'o1' });
    const permissions = registry.capabilities[role];
    assert.equal(permissions.template, false, roles.join('+'));
    assert.equal(permissions.versionDecision, false, roles.join('+'));
    assert.equal(permissions.apartments, false, roles.join('+'));
    if (mixed) assert.equal(permissions.worker, false, roles.join('+'));
    await assert.rejects(
      api.previewAssignment({ objectId: 'o1', kind: 'template', ids: ['a1'] }),
      code('FORBIDDEN'),
      roles.join('+'),
    );
    await assert.rejects(
      api.previewTemplateVersionDecision({
        objectId: 'o1',
        rowId: 'a1',
        targetId: 't1',
        choice: 'apply',
        expectedRevision: registry.revision,
      }),
      code('FORBIDDEN'),
      roles.join('+'),
    );
    if (mixed) {
      await assert.rejects(
        api.previewAssignment({ objectId: 'o1', kind: 'worker', ids: ['a1'] }),
        code('FORBIDDEN'),
      );
    }
  }
});

test('шаблоны и редактор: allow(engineer) по ролям аккаунта, смешанная сторона fail closed', async () => {
  for (const roles of ENGINEER_ROLE_SETS) {
    const { api } = await login(roles);
    const list = await api.listTemplateFamilies({ objectId: 'o1' });
    assert.equal(list.capabilities.create, true, roles.join('+'));
    const editor = await api.getTemplateEditor({ objectId: 'o1', templateId: 't1' });
    assert.equal(editor.capabilities.layoutRevision, true, roles.join('+'));
    assert.equal(editor.capabilities.newVersion, true, roles.join('+'));
  }
  for (const roles of [['admin'], ['rp']]) {
    const { api } = await login(roles);
    const list = await api.listTemplateFamilies({ objectId: 'o1' });
    assert.equal(list.capabilities.create, false);
    const editor = await api.getTemplateEditor({ objectId: 'o1', templateId: 't1' });
    assert.deepEqual(
      [editor.mode, editor.capabilities.layoutRevision, editor.capabilities.newVersion],
      ['view', false, false],
    );
    await assert.rejects(
      api.createTemplate({ objectId: 'o1', name: 'Новый', expectedRevision: 0 }),
      code('FORBIDDEN'),
    );
  }
  for (const roles of MIXED_SIDE_SETS) {
    const { api } = await login(roles);
    await assert.rejects(
      api.listTemplateFamilies({ objectId: 'o1' }),
      code('FORBIDDEN'),
      roles.join('+'),
    );
    await assert.rejects(
      api.getTemplateEditor({ objectId: 'o1', templateId: 't1' }),
      code('FORBIDDEN'),
      roles.join('+'),
    );
    await assert.rejects(
      api.createTemplate({ objectId: 'o1', name: 'Новый', expectedRevision: 0 }),
      code('FORBIDDEN'),
      roles.join('+'),
    );
  }
});

test('тело запроса не расширяет права и объектную область', async () => {
  const admin = await login(['admin']);
  for (const spoof of [{ roles: ['engineer'] }, { roles: ['admin', 'engineer'] }]) {
    await assert.rejects(
      admin.api.previewAssignment({ objectId: 'o1', kind: 'template', ids: ['a1'], ...spoof }),
      code('FORBIDDEN'),
    );
  }
  // Подмена роли операции не принимается (роль сессии — admin).
  await assert.rejects(
    admin.api.previewAssignment({
      objectId: 'o1',
      kind: 'template',
      ids: ['a1'],
      role: 'engineer',
    }),
    code('FORBIDDEN'),
  );
  // rp+engineer без доступа к o1: ни реестра, ни шаблонов, ни назначения.
  const scoped = await login(['rp', 'engineer'], { objects: ['o2'] });
  await assert.rejects(scoped.api.getRegistry({ objectId: 'o1' }), code('NOT_FOUND'));
  await assert.rejects(scoped.api.listTemplateFamilies({ objectId: 'o1' }), code('NOT_FOUND'));
  await assert.rejects(
    scoped.api.previewAssignment({ objectId: 'o1', kind: 'template', ids: ['a1'] }),
    code('NOT_FOUND'),
  );
  const inactive = await login(['admin', 'engineer'], { active: false });
  await assert.rejects(
    inactive.api.previewAssignment({ objectId: 'o1', kind: 'template', ids: ['a1'] }),
    code('FORBIDDEN'),
  );
});

test('HTTP-контракт: versionDecision — boolean, сторона застройщика прав инженера не получает', async () => {
  const { createHttpApplicationApi } = await import('../api/http-application.mjs');
  const registry = (role, rights) => ({
    revision: 1,
    objectId: 'o1',
    rows: [],
    templates: [],
    workers: [],
    roles: { [role]: role },
    stages: {},
    capabilities: { [role]: rights },
    session: { actorId: 'u1', role, displayName: 'U', csrfToken: 'csrf' },
  });
  const call = (body) =>
    createHttpApplicationApi({
      fetchImpl: async (url) =>
        new Response(JSON.stringify(url.endsWith('/session') ? body.session : body), {
          status: 200,
        }),
    }).getRegistry({ objectId: 'o1' });
  const ok = await call(registry('admin', { template: true, worker: true, versionDecision: true }));
  assert.equal(ok.capabilities.admin.versionDecision, true, 'admin+engineer: право от сервера');
  await assert.rejects(
    call(registry('admin', { template: true, worker: true, versionDecision: 'yes' })),
    code('CONTRACT'),
  );
  assert.ok(
    await call(registry('dev', { template: false, worker: false, versionDecision: false })),
  );
  for (const rights of [
    { template: false, worker: false, versionDecision: true },
    { template: true, worker: false },
  ]) {
    await assert.rejects(call(registry('dev', rights)), code('CONTRACT'));
  }
});
