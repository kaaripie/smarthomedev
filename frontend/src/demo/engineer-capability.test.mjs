// v8.12 allow('engineer') = access() && me().roles.includes('engineer'): право инженера даёт любая
// из ролей учётной записи (порядок и основная роль не важны), admin его не наследует, объектная
// область не расширяется, смешанная со стороной застройщика запись — fail closed. Р-137:
// Администратор – сторона застройщика; квартиры и назначение шаблона у него свои, не инженерные. Роли и право
// берутся только из учётной записи сессии, не из тела запроса.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApplicationApi } from './application-api.ts';
import { initialRegistryState } from './initial-state.ts';
import { ensureUsersObjectState } from '../users_object/methods.ts';
import {
  allowEngineer,
  effectiveRoles,
  engineerCapable,
  workerAssignCapable,
} from '../users_object/rules.ts';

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
  ['rp', 'engineer'],
  ['engineer', 'rp'],
  ['engineer', 'tech'],
  ['rp', 'engineer', 'tech'],
];
const DENIED_ROLE_SETS = [['rp'], ['rp', 'tech'], ['tech']];
const MIXED_SIDE_SETS = [
  ['admin', 'engineer'],
  ['engineer', 'admin'],
  ['manager', 'engineer'],
  ['admin', 'engineer', 'manager'],
];

const code = (expected) => (error) => error?.code === expected;

test('правило: engineerCapable/workerAssignCapable/effectiveRoles по всем ролям', () => {
  for (const roles of ENGINEER_ROLE_SETS) {
    assert.equal(engineerCapable({ roles }), true, roles.join('+'));
    assert.equal(engineerCapable({ roles: [...roles].reverse() }), true, 'порядок не важен');
    assert.equal(workerAssignCapable({ roles }), true, roles.join('+'));
  }
  for (const roles of [...DENIED_ROLE_SETS, ['admin']])
    assert.equal(engineerCapable({ roles }), false);
  for (const roles of MIXED_SIDE_SETS) {
    assert.equal(engineerCapable({ roles }), false, roles.join('+'));
    assert.equal(workerAssignCapable({ roles }), false, roles.join('+'));
    assert.ok(effectiveRoles(roles).every((role) => ['admin', 'manager'].includes(role)));
  }
  assert.equal(workerAssignCapable({ roles: ['rp'] }), true);
  assert.equal(workerAssignCapable({ roles: ['admin'] }), false, 'Р-137: наладчиков назначает РП');
  assert.equal(workerAssignCapable({ roles: ['tech'] }), false);
  // Роли из учётной записи главнее роли операции; без roles — прежнее правило по role.
  assert.equal(engineerCapable({ role: 'engineer', roles: ['admin'] }), false);
  assert.equal(engineerCapable({ role: 'engineer' }), true);
  assert.equal(engineerCapable({ role: 'admin' }), false);
});

test('allowEngineer: активный аккаунт и доступный объект обязательны', () => {
  const state = ensureUsersObjectState(initialRegistryState());
  // Р-137: Администратор видит все объекты, но прав инженера не получает; с инженером – смешанная сторона.
  for (const roles of [['admin'], ['admin', 'engineer']])
    assert.equal(
      allowEngineer({ state, me: { id: 'x', roles, objects: [], active: true }, objectId: 'o2' }),
      false,
      roles.join('+'),
    );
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
      [permissions.template, permissions.worker, permissions.apartments],
      [true, true, true],
      roles.join('+'),
    );
    const preview = await api.previewAssignment({ objectId: 'o1', kind: 'template', ids: ['a1'] });
    assert.equal(preview.kind, 'template');
    // Р-133: решений по версии нет – ни права, ни метода.
    assert.equal('versionDecision' in permissions, false);
    assert.equal(typeof api.previewTemplateVersionDecision, 'undefined');
  }
});

test('реестр Администратора: квартиры и шаблон – да, наладчик – нет (Р-02, Р-106, Р-137)', async () => {
  const { api, role } = await login(['admin']);
  assert.equal(role, 'admin');
  const permissions = (await api.getRegistry({ objectId: 'o1' })).capabilities.admin;
  assert.deepEqual(
    [permissions.template, permissions.worker, permissions.apartments],
    [true, false, true],
  );
  const preview = await api.previewAssignment({ objectId: 'o1', kind: 'template', ids: ['a1'] });
  assert.equal(preview.kind, 'template');
  await assert.rejects(
    api.previewAssignment({ objectId: 'o1', kind: 'worker', ids: ['a1'] }),
    code('FORBIDDEN'),
  );
});

test('реестр: без роли инженера и для смешанной стороны — только чтение и отказ', async () => {
  for (const roles of [...DENIED_ROLE_SETS, ...MIXED_SIDE_SETS]) {
    const { api, role } = await login(roles);
    const mixed = MIXED_SIDE_SETS.includes(roles);
    const registry = await api.getRegistry({ objectId: 'o1' });
    const permissions = registry.capabilities[role];
    assert.equal(permissions.template, false, roles.join('+'));
    assert.equal(permissions.apartments, false, roles.join('+'));
    if (mixed) assert.equal(permissions.worker, false, roles.join('+'));
    await assert.rejects(
      api.previewAssignment({ objectId: 'o1', kind: 'template', ids: ['a1'] }),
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
    assert.equal('layoutRevision' in editor.capabilities, false, roles.join('+'));
    assert.equal(editor.capabilities.newVersion, true, roles.join('+'));
  }
  for (const roles of [['admin'], ['rp']]) {
    const { api } = await login(roles);
    const list = await api.listTemplateFamilies({ objectId: 'o1' });
    assert.equal(list.capabilities.create, false);
    const editor = await api.getTemplateEditor({ objectId: 'o1', templateId: 't1' });
    assert.deepEqual(
      [editor.mode, editor.capabilities.newVersion, editor.lock],
      ['view', false, null],
    );
    await assert.rejects(
      api.createTemplate({ objectId: 'o1', name: 'Новый', expectedRevision: 0 }),
      code('FORBIDDEN'),
    );
  }
  for (const roles of MIXED_SIDE_SETS) {
    const { api } = await login(roles);
    // Смешанная сторона сводится к ролям застройщика: Администратор только читает шаблоны.
    if (roles.includes('admin')) {
      const list = await api.listTemplateFamilies({ objectId: 'o1' });
      assert.equal(list.capabilities.create, false, roles.join('+'));
      const editor = await api.getTemplateEditor({ objectId: 'o1', templateId: 't1' });
      assert.equal(editor.mode, 'view', roles.join('+'));
      await assert.rejects(
        api.createTemplate({ objectId: 'o1', name: 'Новый', expectedRevision: 0 }),
        code('FORBIDDEN'),
        roles.join('+'),
      );
      continue;
    }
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
  const rp = await login(['rp']);
  for (const spoof of [{ roles: ['engineer'] }, { roles: ['rp', 'engineer'] }]) {
    await assert.rejects(
      rp.api.previewAssignment({ objectId: 'o1', kind: 'template', ids: ['a1'], ...spoof }),
      code('FORBIDDEN'),
    );
  }
  // Подмена роли операции не принимается (роль сессии — rp).
  await assert.rejects(
    rp.api.previewAssignment({
      objectId: 'o1',
      kind: 'template',
      ids: ['a1'],
      role: 'engineer',
    }),
    code('FORBIDDEN'),
  );
  // Администратор не назначает наладчика и подменой ролей это право не получает.
  const admin = await login(['admin']);
  for (const spoof of [{}, { roles: ['rp'] }, { role: 'rp' }])
    await assert.rejects(
      admin.api.previewAssignment({ objectId: 'o1', kind: 'worker', ids: ['a1'], ...spoof }),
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
  const inactive = await login(['rp', 'engineer'], { active: false });
  await assert.rejects(
    inactive.api.previewAssignment({ objectId: 'o1', kind: 'template', ids: ['a1'] }),
    code('FORBIDDEN'),
  );
});

test('HTTP-контракт: template — boolean, сторона застройщика прав инженера не получает', async () => {
  const { createHttpApplicationApi } = await import('../api/http-application.ts');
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
  const ok = await call(registry('admin', { template: true, worker: false }));
  assert.equal(ok.capabilities.admin.template, true, 'Администратор: право от сервера (Р-106)');
  await assert.rejects(
    call(registry('admin', { template: 'yes', worker: false })),
    code('CONTRACT'),
  );
  assert.ok(await call(registry('manager', { template: false, worker: false })));
  await assert.rejects(
    call(registry('manager', { template: true, worker: false })),
    code('CONTRACT'),
  );
});
