// HTTP-контракт приглашений в едином API кабинета: маршруты, cookie-сессия, CSRF, тело без
// идентичности, обязательная ревизия в ответе на команду. Сервер Go повторяет эти правила.
import assert from 'node:assert/strict';
import test from 'node:test';
import { applicationRoutes, createHttpApplicationApi } from '../api/http-application.mjs';
import { createLazyApplicationApi } from '../api/application.mjs';
import { residentInvitationRequestFields, residentInvitationRoutes } from './routes.mjs';
import { createResidentInvitationMethods } from './invitation-methods.mjs';

function fakeFetch(respond) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined });
    const { status = 200, body } = respond(url, init) ?? {};
    return { ok: status < 400, status, json: async () => body };
  };
  return { calls, impl };
}
const SESSION = { actorId: 'manager', role: 'manager', displayName: 'М', csrfToken: 'csrf-1' };

test('маршруты приглашений входят в applicationRoutes и в ленивый API кабинета', () => {
  for (const [name, path] of Object.entries(residentInvitationRoutes)) {
    assert.equal(applicationRoutes[name], path);
    assert.match(path, /^\/(queries|commands)\/[a-z-]+$/);
    assert.ok(residentInvitationRequestFields[name], name);
    for (const field of residentInvitationRequestFields[name]) {
      assert.ok(!['role', 'actorId', 'objectIds'].includes(field), `${name}.${field}`);
    }
  }
  const lazy = createLazyApplicationApi({ mode: 'http', baseUrl: '/api/cabinet/v1' });
  for (const name of Object.keys(residentInvitationRoutes))
    assert.equal(typeof lazy[name], 'function');
  // Все операции эмулятора имеют HTTP-маршрут, и наоборот.
  const methods = createResidentInvitationMethods({ read() {}, save() {}, ApiError: Error });
  assert.deepEqual(Object.keys(methods).sort(), Object.keys(residentInvitationRoutes).sort());
});

test('HTTP: команда идёт с cookie и CSRF, без role/actorId; ответ без revision — исход неизвестен', async () => {
  const { calls, impl } = fakeFetch((url) => {
    if (url.endsWith('/session')) return { body: SESSION };
    if (url.endsWith('/commands/issue-apartment-invitation')) return { body: { rowId: 'a6' } };
    // Пустой обзор в контракте staff-invitation-contract (scope из сессии, без строк).
    return {
      body: {
        objectId: 'o1',
        actorId: 'manager',
        role: 'manager',
        revision: 7,
        lifetimes: { week: 'Неделя', month: 'Месяц', halfyear: 'Полгода', year: 'Год' },
        managers: [],
        myContactsMissing: false,
        rows: [],
      },
    };
  });
  const api = createHttpApplicationApi({ baseUrl: '/api/cabinet/v1', fetchImpl: impl });
  await api.getInvitationOverview({ objectId: 'o1' });
  const query = calls.at(-1);
  assert.equal(query.url, '/api/cabinet/v1/queries/resident-invitations');
  assert.equal(query.init.credentials, 'include');
  assert.deepEqual(query.body, { objectId: 'o1' });
  await assert.rejects(
    api.issueApartmentInvitation({
      objectId: 'o1',
      rowId: 'a6',
      lifetime: 'month',
      expectedRevision: 7,
      role: 'dev',
      actorId: 'someone-else',
    }),
    (e) => e.code === 'OUTCOME_UNKNOWN',
  );
  const command = calls.at(-1);
  assert.equal(command.url, '/api/cabinet/v1/commands/issue-apartment-invitation');
  assert.equal(command.init.method, 'POST');
  assert.equal(command.init.headers['X-CSRF-Token'], 'csrf-1');
  assert.deepEqual(command.body, {
    objectId: 'o1',
    rowId: 'a6',
    lifetime: 'month',
    expectedRevision: 7,
  });
  // После неизвестного исхода следующая команда требует обновления данных.
  await assert.rejects(
    api.revokeApartmentInvitation({ objectId: 'o1', rowId: 'a6', expectedRevision: 7 }),
    (e) => e.code === 'REFRESH_REQUIRED',
  );
});

test('HTTP: 403/409 сервера передаются в UI с кодом и текстом', async () => {
  const { impl } = fakeFetch((url) => {
    if (url.endsWith('/session')) return { body: SESSION };
    return {
      status: 403,
      body: { error: { message: 'Отозвать приглашение может только ответственный менеджер' } },
    };
  });
  const api = createHttpApplicationApi({ baseUrl: '/api/cabinet/v1', fetchImpl: impl });
  await assert.rejects(
    api.revokeApartmentInvitation({ objectId: 'o1', rowId: 'a6', expectedRevision: 1 }),
    (e) =>
      e.code === 'FORBIDDEN' &&
      e.message === 'Отозвать приглашение может только ответственный менеджер',
  );
});
