import { unpackStoredKitState } from '../api/kit-lifecycle.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialRegistryState } from '../demo/initial-state.ts';
import { ensureUsersObjectState } from '../users_object/methods.ts';
import { createDemoApplicationApi } from '../demo/application-api.ts';

// UC-12 и общая серверная capability (v8.12 allow('engineer') = любая роль учётной записи,
// has('tech') + назначенный наладчик). Роли — только от сессии, не из тела запроса;
// смешанная со стороной застройщика запись — отказ.
const KEY = 'smarthome-sdds-registry-v1';
function app(patchPeople = {}) {
  const state = ensureUsersObjectState(initialRegistryState());
  for (const person of state.people)
    if (patchPeople[person.id]) person.roles = patchPeople[person.id];
  const a3 = state.rows.find((r) => r.id === 'a3');
  a3.paused = true;
  // Новая версия семейства a3: работа по изменению возникает только из решения «Обновить».
  const current = state.templates.find((t) => t.id === a3.tpl);
  const next = structuredClone(current);
  next.id = current.family + '-v' + (current.version + 1);
  next.version = current.version + 1;
  next.positions = current.positions.slice(0, -1);
  state.templates.push(next);
  const data = new Map([[KEY, JSON.stringify(state)]]);
  const storage = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
  const api = createDemoApplicationApi(storage);
  const row = () => unpackStoredKitState(JSON.parse(data.get(KEY))).rows.find((r) => r.id === 'a3');
  return { api, row };
}
async function assign(ctx, actorId, extra = {}) {
  await ctx.api.switchDemoAccount({ actorId });
  const { revision } = await ctx.api.getRegistry({ objectId: 'o1' });
  const row = ctx.row();
  return ctx.api.decideTemplateVersion({
    objectId: 'o1',
    rowId: 'a3',
    targetId: row.tpl + '-v' + (row.version + 1),
    choice: 'apply',
    expectedRevision: revision,
    ...extra,
  });
}
const denied = (p) => assert.rejects(p, (e) => ['FORBIDDEN', 'NOT_FOUND'].includes(e.code));

test('UC-12: инженер по любой роли учётной записи (оба порядка), основная роль не важна', async () => {
  for (const roles of [
    ['rp', 'engineer'],
    ['engineer', 'rp'],
  ]) {
    const ctx = app({ rp: roles });
    await assign(ctx, 'rp');
    assert.equal(ctx.row().changeWork.status, 'Назначена', roles.join('+'));
    const { revision } = await ctx.api.getRegistry({ objectId: 'o1' });
    await ctx.api.cancelChangeWork({ objectId: 'o1', rowId: 'a3', expectedRevision: revision });
    assert.equal(ctx.row().changeWork.status, 'Отменена', roles.join('+'));
  }
});

test('UC-12: admin без engineer, сторона застройщика и roles из тела прав не дают', async () => {
  await denied(assign(app(), 'admin'));
  await denied(assign(app({ engineer: ['engineer', 'manager'] }), 'engineer'));
  await denied(assign(app({ manager: ['manager', 'engineer'] }), 'manager'));
  const ctx = app();
  await denied(assign(ctx, 'rp', { roles: ['engineer'] }));
  assert.equal(ctx.row().changeWork, undefined);
});

test('UC-12: работа наладчика по праву tech при основной роли инженера', async () => {
  const ctx = app({ w1: ['engineer', 'tech'] });
  await assign(ctx, 'engineer');
  await ctx.api.switchDemoAccount({ actorId: 'w1' });
  const { revision } = await ctx.api.getRegistry({ objectId: 'o1' });
  await ctx.api.startChangeWork({ objectId: 'o1', rowId: 'a3', expectedRevision: revision });
  // Отключать нечего: выборочное обновление применяется сразу при старте.
  assert.equal(ctx.row().changeWork.status, 'Применена');
  // Наладчик без права инженера не назначает и не отменяет.
  const other = app();
  await denied(assign(other, 'w1'));
});
