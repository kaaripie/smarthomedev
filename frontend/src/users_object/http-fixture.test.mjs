// Независимый HTTP-стенд (node:http, своё состояние, без эмулятора ЛК): что реально уходит по
// проводу для восстановления и выдачи объектов. Сессия – HttpOnly cookie + CSRF, роль и объекты
// актора сервер берёт из сессии, а не из тела запроса.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHttpApplicationApi } from '../api/http-application.mjs';
import { usersObjectRequestFields, usersObjectRoutes } from './routes.mjs';

const OBJECTS = { o1: 'Объект 1', o2: 'Объект 2', o3: 'Отель 1' };

async function stand() {
  const state = {
    revision: 5,
    people: {
      p1: {
        id: 'p1',
        name: 'Сотрудник Стенда',
        email: ['p1', 'example.invalid'].join('@'),
        active: false,
        objects: [],
      },
    },
  };
  const seen = [];
  const server = createServer(async (req, res) => {
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined;
    const path = req.url.replace('/api/cabinet/v1', '');
    seen.push({ path, cookie: req.headers.cookie, csrf: req.headers['x-csrf-token'], body });
    if (path === '/session')
      return send(
        200,
        {
          actorId: 'srv-admin',
          role: 'admin',
          displayName: 'Администратор стенда',
          csrfToken: 'csrf-1',
        },
        { 'Set-Cookie': 'lk_session=s-1; HttpOnly; SameSite=Strict; Path=/' },
      );
    if (req.headers.cookie !== 'lk_session=s-1')
      return send(401, { error: { message: 'no session' } });
    if (req.headers['x-csrf-token'] !== 'csrf-1') return send(403, { error: { message: 'csrf' } });
    const op = Object.entries(usersObjectRoutes).find(([, p]) => p === path)?.[0];
    const allowed = usersObjectRequestFields[op] || [];
    const extra = Object.keys(body || {}).filter((key) => !allowed.includes(key));
    if (extra.length) return send(422, { error: { message: 'Лишние поля: ' + extra.join(',') } });
    const valid = (ids) => Array.isArray(ids) && ids.every((id) => Object.hasOwn(OBJECTS, id));
    const row = (p) => ({ ...p, objects: p.objects.map((id) => OBJECTS[id]) });
    if (op === 'listEmployees')
      return send(200, { revision: state.revision, items: Object.values(state.people).map(row) });
    if (op === 'restoreEmployee' || op === 'grantObjectAccess') {
      if (body.expectedRevision !== state.revision)
        return send(409, { error: { message: 'stale' } });
      if (!valid(body.accessObjectIds)) return send(422, { error: { message: 'objects' } });
      const ids = op === 'restoreEmployee' ? [body.personId] : body.personIds;
      for (const id of ids) {
        const p = state.people[id];
        if (op === 'restoreEmployee') {
          p.active = true;
          p.objects = [...body.accessObjectIds];
        } else p.objects = [...new Set([...p.objects, ...body.accessObjectIds])];
      }
      state.revision++;
      return send(200, { revision: state.revision, changedIds: ids });
    }
    return send(404, { error: { message: 'unknown ' + path } });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/cabinet/v1`;
  // Node fetch не хранит cookie: минимальная «банка» как у браузера при credentials: 'include'.
  let jar = '';
  const fetchImpl = async (url, options) => {
    assert.equal(options.credentials, 'include');
    const response = await fetch(url, {
      ...options,
      headers: { ...options.headers, ...(jar ? { Cookie: jar } : {}) },
    });
    const set = response.headers.get('set-cookie');
    if (set) jar = set.split(';')[0];
    return response;
  };
  const api = createHttpApplicationApi({ baseUrl: base, fetchImpl });
  return { api, seen, state, close: () => server.close() };
}

test('HTTP: восстановление выдаёт ровно выбранные объекты (accessObjectIds, cookie-сессия)', async () => {
  const { api, seen, state, close } = await stand();
  try {
    // UI-вызов как в AllPeoplePage: identity из демо и objectIds сессии клиент обязан срезать.
    const list = await api.listEmployees({ role: 'admin', actorId: 'srv-admin', objectId: 'o1' });
    await api.restoreEmployee({
      role: 'admin',
      actorId: 'srv-admin',
      objectIds: ['o1', 'o2', 'o3'],
      objectId: 'o1',
      personId: 'p1',
      accessObjectIds: ['o2'],
      expectedRevision: list.revision,
    });
    const call = seen.find((c) => c.path === '/commands/restore-employee');
    assert.equal(call.cookie, 'lk_session=s-1');
    assert.equal(call.csrf, 'csrf-1');
    assert.deepEqual(call.body, {
      objectId: 'o1',
      personId: 'p1',
      accessObjectIds: ['o2'],
      expectedRevision: 5,
    });
    // Положительный контроль: выбранный объект выдан; отрицательный: другие объекты администратора – нет.
    const reread = await api.listEmployees({ objectId: 'o1' });
    const p1 = reread.items.find((p) => p.id === 'p1');
    assert.deepEqual(p1.objects, ['Объект 2']);
    assert.ok(!p1.objects.includes('Объект 1') && !p1.objects.includes('Отель 1'));
    assert.deepEqual(state.people.p1.objects, ['o2']);

    await api.grantObjectAccess({
      objectId: 'o1',
      personIds: ['p1'],
      accessObjectIds: ['o3'],
      expectedRevision: reread.revision,
    });
    const grant = seen.find((c) => c.path === '/commands/grant-object-access');
    assert.deepEqual(Object.keys(grant.body).sort(), [
      'accessObjectIds',
      'expectedRevision',
      'objectId',
      'personIds',
    ]);
    assert.deepEqual(state.people.p1.objects, ['o2', 'o3']);
  } finally {
    close();
  }
});
