// Независимый HTTP-стенд (node:http, своё состояние, без эмулятора ЛК) для «Параметров квартиры»:
// что реально уходит по проводу, отказы сервера доходят до UI текстом, архивная запись и запись
// при конфликте ревизии не меняются, после успеха перечитывание показывает новые значения.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHttpApplicationApi } from '../api/http-application.mjs';
import { registryForWorkspace } from '../cabinet-route.mjs';
import {
  apartmentParamsError,
  apartmentParamsRequestFields,
  paramsBlocker,
  paramsTexts,
} from './apartment-params.mjs';

async function stand() {
  const state = {
    revision: 3,
    rows: [
      {
        id: 'r1',
        obj: 'o1',
        number: '11',
        floor: 1,
        section: 1,
        extra: '',
        externalId: 'AAAA2222',
      },
      {
        id: 'r2',
        obj: 'o1',
        number: '12',
        floor: 1,
        section: 1,
        extra: 'архив',
        externalId: 'BBBB3333',
        shipped: true,
        resident: true,
      },
      {
        id: 'r3',
        obj: 'o2',
        number: '11',
        floor: 2,
        section: 2,
        extra: '',
        externalId: 'CCCC4444',
      },
    ],
  };
  const seen = [];
  let failNext = false;
  const server = createServer(async (req, res) => {
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined;
    const url = new URL(req.url, 'http://stand');
    const path = url.pathname.replace('/api/cabinet/v1', '');
    seen.push({ path, cookie: req.headers.cookie, csrf: req.headers['x-csrf-token'], body });
    const session = {
      actorId: 'srv-eng',
      role: 'engineer',
      displayName: 'Инженер стенда',
      csrfToken: 'csrf-1',
    };
    if (path === '/session')
      return send(200, session, {
        'Set-Cookie': 'lk_session=s-1; HttpOnly; SameSite=Strict; Path=/',
      });
    if (req.headers.cookie !== 'lk_session=s-1')
      return send(401, { error: { message: 'no session' } });
    if (path === '/registry') {
      const objectId = url.searchParams.get('objectId');
      return send(
        200,
        {
          session,
          revision: state.revision,
          objectId,
          objectLabel: 'Объект стенда',
          rows: state.rows
            .filter((row) => row.obj === objectId)
            // Архивная строка «У жителя» идёт по своему allowlist: поля правки в ней нет.
            .map((row) => (row.resident ? row : { ...row, paramsEditable: !paramsBlocker(row) })),
          templates: [],
          workers: [],
          roles: { engineer: 'Инженер' },
          stages: {},
          capabilities: { engineer: { template: true, worker: true, apartments: true } },
        },
        { 'Set-Cookie': 'lk_session=s-1; HttpOnly; SameSite=Strict; Path=/' },
      );
    }
    if (req.headers['x-csrf-token'] !== 'csrf-1') return send(403, { error: { message: 'csrf' } });
    if (path !== '/commands/update-apartment-params')
      return send(404, { error: { message: 'unknown ' + path } });
    const extra = Object.keys(body).filter((key) => !apartmentParamsRequestFields.includes(key));
    if (extra.length) return send(422, { error: { message: 'Лишние поля: ' + extra.join(',') } });
    if (failNext) {
      failNext = false;
      return send(502, { error: { message: 'gateway' } });
    }
    const row = state.rows.find(
      (item) => item.id === body.apartmentId && item.obj === body.objectId,
    );
    if (!row) return send(404, { error: { message: 'Запись недоступна' } });
    if (body.expectedRevision !== state.revision)
      return send(409, { error: { message: paramsTexts.staleForm, reason: 'STALE_REVISION' } });
    const blocker = paramsBlocker(row);
    if (blocker) return send(409, { error: { message: blocker, reason: 'APARTMENT_LOCKED' } });
    const error = apartmentParamsError(body);
    if (error) return send(422, { error: { message: error } });
    Object.assign(row, {
      section: Number(String(body.section).trim()),
      floor: String(body.floor ?? '').trim() === '' ? '' : Number(String(body.floor).trim()),
      extra: String(body.extra ?? '').trim(),
    });
    state.revision++;
    return send(200, { revision: state.revision, message: paramsTexts.saved });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/cabinet/v1`;
  // Node fetch не хранит cookie: минимальная «банка» как у браузера при credentials: 'include'.
  let jar = '';
  const fetchImpl = async (target, options) => {
    assert.equal(options.credentials, 'include');
    const response = await fetch(target, {
      ...options,
      headers: { ...options.headers, ...(jar ? { Cookie: jar } : {}) },
    });
    const set = response.headers.get('set-cookie');
    if (set) jar = set.split(';')[0];
    return response;
  };
  // Вход вне кабинета (SSO) выдаёт HttpOnly cookie; дальше всё — через клиент кабинета.
  await fetchImpl(base + '/session', { credentials: 'include' });
  const api = createHttpApplicationApi({ baseUrl: base, fetchImpl });
  const scoped = registryForWorkspace(api, {
    selectedObjectId: 'o1',
    account: { id: 'srv-eng' },
    role: 'engineer',
  });
  return {
    api: scoped,
    seen,
    state,
    failNext: () => (failNext = true),
    close: () => server.close(),
  };
}

const reject = async (promise, code, message) =>
  assert.rejects(promise, (error) => {
    assert.equal(error.code, code);
    if (message) assert.equal(error.message, message);
    return true;
  });

test('HTTP-стенд: команда уходит без роли/актора, с cookie и CSRF; перечитывание видит правку', async () => {
  const { api, seen, state, close } = await stand();
  try {
    const registry = await api.getRegistry();
    assert.equal(registry.rows.find((row) => row.id === 'r1').paramsEditable, true);
    assert.equal('paramsEditable' in registry.rows.find((row) => row.id === 'r2'), false);
    // Вызов как в ApartmentParamsDialog: role клиент обязан срезать, объект — из рабочей области.
    const result = await api.updateApartmentParams({
      role: 'engineer',
      apartmentId: 'r1',
      floor: '',
      section: '4',
      extra: ' кладовая ',
      expectedRevision: registry.revision,
    });
    assert.equal(result.message, 'Параметры квартиры сохранены');
    const call = seen.find((item) => item.path === '/commands/update-apartment-params');
    assert.equal(call.cookie, 'lk_session=s-1');
    assert.equal(call.csrf, 'csrf-1');
    assert.deepEqual(call.body, {
      apartmentId: 'r1',
      floor: '',
      section: '4',
      extra: ' кладовая ',
      expectedRevision: 3,
      objectId: 'o1',
    });
    const reread = await api.getRegistry();
    const r1 = reread.rows.find((row) => row.id === 'r1');
    assert.deepEqual(
      [r1.number, r1.floor, r1.section, r1.extra, r1.externalId],
      ['11', '', 4, 'кладовая', 'AAAA2222'],
    );
    // Одноимённая квартира другого объекта не тронута.
    assert.deepEqual(state.rows[2], {
      id: 'r3',
      obj: 'o2',
      number: '11',
      floor: 2,
      section: 2,
      extra: '',
      externalId: 'CCCC4444',
    });
  } finally {
    close();
  }
});

test('HTTP-стенд: отказы сервера (архив, ревизия, проверка, лишние поля, чужой объект) без записи', async () => {
  const { api, state, failNext, close } = await stand();
  try {
    const registry = await api.getRegistry();
    const before = JSON.stringify(state.rows);
    const base = { apartmentId: 'r1', floor: '1', section: '2', extra: '' };
    await reject(
      api.updateApartmentParams({
        ...base,
        apartmentId: 'r2',
        expectedRevision: registry.revision,
      }),
      'CONFLICT',
      paramsTexts.resident,
    );
    await reject(
      api.updateApartmentParams({ ...base, expectedRevision: registry.revision - 1 }),
      'CONFLICT',
      paramsTexts.staleForm,
    );
    await reject(
      api.updateApartmentParams({ ...base, section: '51', expectedRevision: registry.revision }),
      'VALIDATION',
      paramsTexts.section,
    );
    await reject(
      api.updateApartmentParams({ ...base, number: '99', expectedRevision: registry.revision }),
      'VALIDATION',
      'Лишние поля: number',
    );
    await reject(
      api.updateApartmentParams({ ...base, externalId: 'ZZZZ9999', expectedRevision: 3 }),
      'VALIDATION',
      'Лишние поля: externalId',
    );
    // registryForWorkspace перекрывает objectId объектом рабочей области: r3 из o2 недоступна.
    await reject(
      api.updateApartmentParams({
        ...base,
        apartmentId: 'r3',
        objectId: 'o2',
        expectedRevision: 3,
      }),
      'NOT_FOUND',
    );
    assert.equal(JSON.stringify(state.rows), before);
    assert.equal(state.revision, registry.revision);
    // Неизвестный исход: следующая команда без перечитывания не уходит.
    failNext();
    await reject(
      api.updateApartmentParams({ ...base, expectedRevision: registry.revision }),
      'OUTCOME_UNKNOWN',
    );
    await reject(
      api.updateApartmentParams({ ...base, expectedRevision: registry.revision }),
      'REFRESH_REQUIRED',
    );
    assert.equal(JSON.stringify(state.rows), before);
  } finally {
    close();
  }
});
