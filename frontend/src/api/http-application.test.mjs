import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { applicationRoutes, createHttpApplicationApi } from './http-application.ts';
import { createApplicationApi, createLazyApplicationApi } from './application.ts';
import { serviceRequestRoutes } from '../shipments_service/service-routes.ts';
import {
  serviceCommandDto,
  serviceScope,
  serviceViewDto,
} from '../shipments_service/fixtures/service-contract.test-data.ts';
import { STAFF_INVITATION_QUERIES } from './staff-invitation-contract.ts';

const session = {
  actorId: 'server-user',
  role: 'tech',
  displayName: 'Technician',
  csrfToken: 'csrf',
};
const bootstrap = () => ({
  revision: 7,
  rows: [],
  templates: [],
  workers: [{ id: session.actorId, name: session.displayName }],
  roles: { tech: 'Technician' },
  stages: {},
  capabilities: { tech: { template: false, worker: false } },
  session: { ...session },
});
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

function fixture(reply = () => json({ revision: 8 })) {
  const calls = [];
  const api = createHttpApplicationApi({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith('/registry')) return json(bootstrap());
      if (url.endsWith('/session')) return json(session);
      return reply(url, options);
    },
  });
  return { api, calls };
}

test('HTTP ownership errors retain the contracted reason and matching status', async () => {
  for (const [status, reason] of [
    [422, 'INSTALLER_REQUIRED'],
    [409, 'INSTALLER_LOCKED'],
  ]) {
    const { api } = fixture(() =>
      json({ error: { reason, message: 'Назначение недоступно' } }, status),
    );
    await api.getRegistry();
    await assert.rejects(api.startAssembly({ rowId: 'r', expectedRevision: 7 }), {
      code: reason,
      reason,
    });
  }
});

test('HTTP factory does not read storage and sanitizes the public session', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw Error('Storage must not be used');
    },
  });
  try {
    const api = await createApplicationApi({
      mode: 'http',
      fetchImpl: async () => json(bootstrap()),
    });
    const model = await api.getRegistry();
    assert.equal(model.session.actorId, 'server-user');
    assert.equal(Object.hasOwn(model.session, 'csrfToken'), false);
    assert.equal(model.apiMode, 'http');
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  }
});

test('all routes use cookies and CSRF without trusting client identity', async () => {
  for (const [name, path] of Object.entries(applicationRoutes)) {
    const service = Object.hasOwn(serviceRequestRoutes, name);
    const scope = [
      'getApartmentArchive',
      'getApartmentWorkspace',
      'getReturnToWork',
      'returnToWork',
    ].includes(name)
      ? { objectId: 'object', rowId: 'row' }
      : service
        ? { ...serviceScope }
        : {};
    const { api, calls } = fixture(() =>
      json(
        name === 'getApartmentService'
          ? serviceViewDto(session.role)
          : service
            ? serviceCommandDto()
            : name === 'getWorkspace'
              ? { revision: 8, account: { id: session.actorId }, role: session.role }
              : name === 'getApartmentArchive'
                ? {
                    ...scope,
                    actorId: session.actorId,
                    role: session.role,
                    number: '101',
                    received: true,
                    receivedAt: null,
                    responsible: null,
                    ready: null,
                    events: [],
                  }
                : name === 'getReturnToWork'
                  ? {
                      ...scope,
                      revision: 8,
                      canReturn: false,
                      mode: null,
                      defaultWorker: null,
                      defaultStage: 'packing',
                      stages: [{ value: 'packing', label: 'Упаковка' }],
                    }
                  : name === 'returnToWork'
                    ? { rowId: scope.rowId, revision: 8, mode: 'assembly', serviceId: null }
                    : { revision: 8 },
      ),
    );
    await api.getRegistry();
    const call = api[name]({ ...scope, actorId: 'forged', role: 'admin', expectedRevision: 7 });
    // Запросы приглашений сотрудника застройщика: ответ без scope/формы — CONTRACT (запрос ушёл).
    if (
      ['getWorkArchive', 'getApartmentWorkspace'].includes(name) ||
      STAFF_INVITATION_QUERIES.includes(name)
    )
      await assert.rejects(call, { code: 'CONTRACT' });
    else await call;
    const { url, options } = calls.at(-1);
    assert.equal(url, `/api/cabinet/v1${path}`);
    assert.equal(options.credentials, 'include');
    assert.equal(options.headers['X-CSRF-Token'], 'csrf');
    assert.deepEqual(JSON.parse(options.body), { ...scope, expectedRevision: 7 });
  }
});

for (const [status, code] of [
  [401, 'AUTH_REQUIRED'],
  [403, 'FORBIDDEN'],
  [409, 'CONFLICT'],
  [422, 'VALIDATION'],
]) {
  test(`HTTP ${status} is not retried`, async () => {
    const { api, calls } = fixture(() => json({}, status));
    await api.getRegistry();
    await assert.rejects(api.assign({}), { code });
    assert.equal(calls.length, 2);
  });
}

for (const reply of [
  () => {
    throw Error('offline');
  },
  () => json({}, 503),
  () => new Response('not json'),
  () => json({}),
]) {
  test('uncertain mutations block further commands until refresh', async () => {
    const { api, calls } = fixture(reply);
    await api.getRegistry();
    await assert.rejects(api.assign({}), { outcomeUnknown: true });
    const count = calls.length;
    await assert.rejects(api.startAssembly({}), { code: 'REFRESH_REQUIRED' });
    assert.equal(calls.length, count);
    await api.getRegistry();
    await assert.rejects(api.assign({}), { outcomeUnknown: true });
  });
}

test('malformed data and missing physical-context tokens fail closed', async () => {
  const body = bootstrap();
  body.rows = [
    { id: 'real', number: 42, snapshot: { positions: [{ code: 'H1', type: 'head-hub' }] } },
  ];
  const api = createHttpApplicationApi({ fetchImpl: async () => json(body) });
  await assert.rejects(api.getRegistry(), { code: 'CONTRACT' });
  body.rows[0].uiTokens = { manifest: 'm', heads: { H1: 'h' }, checks: {} };
  assert.equal((await api.getRegistry()).rows[0].id, 'real');
  body.workers = [];
  await assert.rejects(api.getRegistry(), { code: 'CONTRACT' });
});

test('external registry requires an explicitly handed-over status on every row', async () => {
  for (const role of ['dev', 'manager']) {
    const body = {
      ...bootstrap(),
      objectId: 'o1',
      session: { ...session, role },
      roles: { [role]: role },
      capabilities: { [role]: { template: false, worker: false } },
      rows: [{ id: 'delivered', number: 42, shipped: true }],
    };
    const api = createHttpApplicationApi({ fetchImpl: async () => json(body) });
    assert.equal((await api.getRegistry({ objectId: 'o1' })).rows.length, 1);
    for (const shipped of [false, undefined, 'true', 1]) {
      body.rows[1] = { id: 'not-delivered', number: 43, shipped };
      await assert.rejects(api.getRegistry({ objectId: 'o1' }), { code: 'CONTRACT' });
    }
  }
});

test('HTTP workspace uses the current cookie identity, never substitutes an object, and recovers only after explicit refresh', async () => {
  let state = {
    revision: 9,
    account: { id: 'another' },
    role: session.role,
    selectedObjectId: 'o1',
  };
  const { api } = fixture((url) =>
    url.endsWith('/queries/workspace') ? json(state) : json({}, 503),
  );
  await assert.rejects(api.getWorkspace({ objectId: 'o1' }), { code: 'CONTRACT' });
  state = { ...state, account: { id: session.actorId } };
  await assert.rejects(api.getWorkspace({ objectId: 'o2' }), { code: 'CONTRACT' });
  await assert.rejects(api.updateObjectInfo({ objectId: 'o1' }), { code: 'OUTCOME_UNKNOWN' });
  await api.getWorkspace({ objectId: 'o1' });
  await assert.rejects(api.updateObjectInfo({ objectId: 'o1' }), { code: 'REFRESH_REQUIRED' });
  await api.getWorkspace({ objectId: 'o1' }, { reconcile: true });
  await assert.rejects(api.updateObjectInfo({ objectId: 'o1' }), { code: 'OUTCOME_UNKNOWN' });
});

test('invalid config and demo-only commands never fall back to local behavior', async () => {
  await assert.rejects(createLazyApplicationApi({ mode: 'invalid' }).getRegistry(), {
    code: 'CONFIG',
  });
  const { api, calls } = fixture();
  await assert.rejects(api.loadDemo(7), { code: 'DEMO_DISABLED' });
  await assert.rejects(api.resetDemo(), { code: 'DEMO_DISABLED' });
  assert.equal(calls.length, 0);
  for (const baseUrl of ['//host/api', '/\\host/api', '/api?secret=x', 'javascript:alert(1)']) {
    assert.throws(() => createHttpApplicationApi({ baseUrl }), { code: 'CONFIG' });
  }
});

test('loopback HTTP server detects revision conflicts between two clients', async () => {
  let revision = 7;
  const accepted = [];
  const server = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.headers.cookie !== 'sid=test') return res.writeHead(401).end('{}');
    if (req.url === '/api/registry') {
      return res.end(JSON.stringify({ ...bootstrap(), revision }));
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (req.headers['x-csrf-token'] !== 'csrf') return res.writeHead(403).end('{}');
    if (body.expectedRevision !== revision) return res.writeHead(409).end('{}');
    accepted.push(body);
    res.end(JSON.stringify({ revision: ++revision }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const baseUrl = `http://127.0.0.1:${server.address().port}/api`;
    const fetchImpl = (url, options) =>
      fetch(url, {
        ...options,
        headers: { ...options.headers, Cookie: 'sid=test' },
      });
    const first = createHttpApplicationApi({ baseUrl, fetchImpl });
    const second = createHttpApplicationApi({ baseUrl, fetchImpl });
    await first.getRegistry();
    await second.getRegistry();
    await first.recordHeadCheck({ actorId: 'forged', expectedRevision: 7 });
    await assert.rejects(second.recordHeadCheck({ expectedRevision: 7 }), { code: 'CONFLICT' });
    assert.deepEqual(accepted, [{ expectedRevision: 7 }]);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('device operation status is a passive GET that keeps the uncertainty flag', async () => {
  let fail = true;
  const { api, calls } = fixture((url) => {
    if (url.includes('/device-operations/')) return json({ status: 'running', revision: 9 });
    if (fail) return json({ error: { message: 'boom' } }, 500);
    return json({ revision: 10 });
  });
  await api.getRegistry();
  await assert.rejects(api.applyDeviceSettings({ rowId: 'a3', code: 'S2', expectedRevision: 7 }));
  const status = await api.getDeviceOperation({ rowId: 'a3', operationId: 'op/1' });
  assert.deepEqual(status, {
    rowId: 'a3',
    operationId: 'op/1',
    status: 'running',
    pauseRequested: false,
    revision: 9,
  });
  const read = calls.at(-1);
  assert.match(read.url, /\/device-operations\/a3\/op%2F1$/);
  assert.equal(read.options.method, 'GET');
  fail = false;
  await assert.rejects(
    api.sendDeviceCommand({ rowId: 'a3', code: 'S2', command: 'on', expectedRevision: 9 }),
    (e) => e.code === 'REFRESH_REQUIRED',
  );
});

test('previewAssignment и assign: поля проверяются, только если пришли', async () => {
  const input = { kind: 'worker', ids: ['a1'] };
  for (const body of [
    { revision: 8 },
    {
      revision: 8,
      role: session.role,
      kind: 'worker',
      items: [{ id: 'a1', number: '101', eligible: true }],
    },
  ]) {
    const { api } = fixture(() => json(body));
    await api.getRegistry();
    assert.deepEqual(await api.previewAssignment(input), body);
  }
  for (const body of [
    {},
    { revision: -1 },
    { revision: 8, role: 'admin' },
    { revision: 8, kind: 'template' },
    { revision: 8, items: {} },
    { revision: 8, items: [{ id: '' }] },
    { revision: 8, items: [{ id: 'a1', eligible: 'yes' }] },
  ]) {
    const { api } = fixture(() => json(body));
    await api.getRegistry();
    await assert.rejects(api.previewAssignment(input), { code: 'CONTRACT' });
  }
  for (const body of [
    { revision: 8 },
    { revision: 8, changedIds: ['a1'], skipped: [] },
    { revision: 8, changedIds: [], skipped: [{ id: 'a1', eligible: false, reason: 'Нет' }] },
  ]) {
    const { api } = fixture(() => json(body));
    await api.getRegistry();
    assert.deepEqual(await api.assign({ ...input, targetId: 'w1', expectedRevision: 7 }), body);
  }
  for (const body of [
    { revision: 8, changedIds: ['a2'] },
    { revision: 8, changedIds: 'a1' },
    { revision: 8, skipped: [{}] },
  ]) {
    const { api } = fixture(() => json(body));
    await api.getRegistry();
    await assert.rejects(api.assign({ ...input, targetId: 'w1', expectedRevision: 7 }), {
      code: 'OUTCOME_UNKNOWN',
    });
    await assert.rejects(api.startAssembly({}), { code: 'REFRESH_REQUIRED' });
  }
});
