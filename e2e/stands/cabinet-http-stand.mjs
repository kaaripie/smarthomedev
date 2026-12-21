// Контрактный HTTP-стенд API ЛК для e2e HTTP-сборки кабинета (Node, вне публичной сборки).
// Это НЕ сервер ЛК и НЕ УД: за HTTP-контрактом (/api/cabinet/v1) стоит эмулятор ЛК
// (createDemoApplicationApi на памяти). Контракт тот же, что ожидает createHttpApplicationApi:
// - личность только из сессии по HttpOnly-куке; role/actorId/objectIds из тела игнорируются;
// - POST требует X-CSRF-Token сессии; ошибки { error: { code, reason, message, details } };
// - доступ к объекту проверяет эмулятор по своей записи людей/объектов, не по данным браузера.
// Запуск: node stands/cabinet-http-stand.mjs <dist-dir> <port>
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { createDemoApplicationApi } from '../../frontend/src/demo/application-api.ts';
import { applicationRoutes } from '../../frontend/src/api/http-application.ts';
import { createDemoStore } from '../../frontend/src/api/demo.ts';
import { ensureUsersObjectState } from '../../frontend/src/users_object/methods.ts';
import { configuration } from '../../frontend/src/template-versions.ts';
import { headIdentityState } from '../../frontend/src/api/work-session.ts';
import { EXTERNAL_ROLES } from '../../frontend/src/api/types/session.ts';

export const API_BASE = '/api/cabinet/v1';
const COOKIE = 'lk_stand_session';
const statusOf = {
  AUTH_REQUIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  BLOCKED: 409,
  UNSUPPORTED: 409,
  VALIDATION: 422,
  // Предметные коды исполнителя: клиент поднимает reason в код при 422/409.
  INSTALLER_REQUIRED: 422,
  INSTALLER_LOCKED: 409,
  // Целостность и сбой хранилища – ошибка сервера.
  CORRUPT: 500,
  STORAGE: 503,
};
const reasonCodes = new Set(['INSTALLER_REQUIRED', 'INSTALLER_LOCKED']);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.png': 'image/png',
};

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
}

function cookieValue(header = '', name) {
  for (const part of String(header).split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return '';
}

// HTTP-контракт требует серверных uiTokens (manifest/heads/checks) у строк со снимком состава.
// Сервер ЛК выдаёт их сам; стенд выдаёт те же значения, которые эмулятор проверяет в командах
// (его резервные формулы), чтобы команды по токенам сверялись тем же сервером.
function withUiTokens(row, state) {
  // Строка, принятая жителем, — замороженный архив: рабочих токенов у неё нет (контракт архива).
  if (row.resident) return row;
  const source = state.rows.find((item) => item.id === row.id);
  const snapshot = source && configuration(source, state.templates);
  if (!Array.isArray(snapshot?.positions) || !snapshot.positions.length) return row;
  const heads = {};
  const views = {};
  for (const position of snapshot.positions.filter((item) => item?.type?.startsWith('head-'))) {
    const view = headIdentityState(state, source, source.worker, position.code);
    views[position.code] = view.token;
    heads[position.code] = view.token ?? `unbound:${row.id}:${position.code}`;
  }
  const checks = {};
  for (const check of snapshot.headCheckPlan?.checks || []) {
    checks[check.id] = JSON.stringify([snapshot, check, views[check.code] ?? null]);
  }
  const manifest = JSON.stringify({
    id: snapshot.id,
    version: snapshot.version,
    positions: snapshot.positions.map(({ code, type, model }) => [code, type, model]),
  });
  return { ...row, uiTokens: { manifest, heads, checks } };
}

export function createCabinetHttpStand() {
  let storage = memoryStorage();
  let api = createDemoApplicationApi(storage);
  const sessions = new Map();
  const byPath = new Map(Object.entries(applicationRoutes).map(([name, path]) => [path, name]));
  const log = [];
  // Эмулятор держит «текущий логин» – запросы выполняются строго по очереди.
  let queue = Promise.resolve();
  const serial = (task) => {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  };
  async function as(session, operation) {
    await api.switchDemoAccount({ actorId: session.actorId });
    return operation();
  }
  async function identity(actorId) {
    await api.switchDemoAccount({ actorId });
    const workspace = await api.getWorkspace({});
    return { actorId, role: workspace.role, displayName: workspace.account.displayName };
  }
  const error = (status, code, message, extra = {}) => ({
    status,
    body: {
      error: { code, reason: extra.reason ?? null, message, details: extra.details ?? null },
    },
  });

  async function handle(method, url, headers, raw) {
    const { pathname, searchParams } = new URL(url, 'http://stand');
    const sid = cookieValue(headers.cookie, COOKIE);
    const session = sessions.get(sid) || null;
    if (pathname === '/stand/login' && method === 'GET') {
      // Служебный вход стенда (не часть контракта): выдаёт сессию и уводит на кабинет.
      const id = randomUUID();
      try {
        sessions.set(id, {
          ...(await identity(searchParams.get('actor'))),
          csrfToken: randomUUID(),
        });
      } catch {
        return error(404, 'NOT_FOUND', 'Нет учётной записи');
      }
      return {
        status: 302,
        headers: {
          'Set-Cookie': `${COOKIE}=${id}; Path=/; HttpOnly; SameSite=Strict`,
          Location: '/' + (searchParams.get('hash') || ''),
        },
      };
    }
    if (pathname === '/stand/reset' && method === 'POST') {
      storage = memoryStorage();
      api = createDemoApplicationApi(storage);
      sessions.clear();
      log.length = 0;
      return { status: 200, body: { ok: true } };
    }
    if (pathname === '/stand/state' && method === 'GET') {
      return { status: 200, body: createDemoStore(storage).read() };
    }
    if (pathname === '/stand/log' && method === 'GET') return { status: 200, body: log };
    if (!pathname.startsWith(API_BASE + '/')) return null;
    const path = pathname.slice(API_BASE.length);
    if (!session) return error(401, 'AUTH_REQUIRED', 'Требуется вход в систему');
    const { actorId, role, displayName, csrfToken } = session;
    if (method === 'GET' && path === '/session') {
      return { status: 200, body: { actorId, role, displayName, csrfToken } };
    }
    if (method === 'GET' && path === '/registry') {
      const objectId = searchParams.get('objectId') || undefined;
      const registry = await as(session, () => api.getRegistry({ objectId }));
      const state = ensureUsersObjectState(createDemoStore(storage).read());
      return {
        status: 200,
        body: {
          ...registry,
          // Внешней проекции (менеджер, Р-95) рабочие токены не положены (allowlist строк реестра).
          rows: EXTERNAL_ROLES.includes(role)
            ? registry.rows
            : registry.rows.map((row) => withUiTokens(row, state)),
          session: { actorId, role, displayName, csrfToken },
        },
      };
    }
    const name = byPath.get(path);
    if (method !== 'POST' || !name) return error(404, 'NOT_FOUND', 'Операция не найдена');
    if (headers['x-csrf-token'] !== csrfToken) return error(403, 'FORBIDDEN', 'Неверный CSRF');
    let payload;
    try {
      payload = JSON.parse(raw || '{}');
    } catch {
      return error(422, 'VALIDATION', 'Некорректный JSON');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload))
      return error(422, 'VALIDATION', 'Некорректная команда');
    // Личность не принимается из тела ни при каких условиях.
    for (const key of ['role', 'actorId', 'objectIds', 'displayName', 'roles']) delete payload[key];
    log.push({ actorId, name, path });
    const result = await as(session, () => api[name](payload));
    return { status: 200, body: result };
  }

  async function serveStatic(dist, pathname) {
    const root = resolve(dist);
    const file = normalize(join(root, pathname === '/' ? 'index.html' : pathname));
    if (!file.startsWith(root)) return { status: 404, body: { error: { code: 'NOT_FOUND' } } };
    try {
      return {
        status: 200,
        headers: { 'Content-Type': types[extname(file)] || 'application/octet-stream' },
        raw: await readFile(file),
      };
    } catch {
      return { status: 404, headers: { 'Content-Type': 'text/plain' }, raw: 'not found' };
    }
  }

  function listen(dist, port) {
    const server = createServer((req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', async () => {
        let reply;
        try {
          reply = await serial(() =>
            handle(req.method, req.url, req.headers, Buffer.concat(chunks).toString('utf8')),
          );
        } catch (failure) {
          const status = statusOf[failure?.code];
          reply = status
            ? error(status, failure.code, failure.message, {
                reason: failure.reason ?? (reasonCodes.has(failure.code) ? failure.code : null),
                details: failure.details,
              })
            : error(500, 'INTERNAL', 'Внутренняя ошибка стенда');
        }
        if (!reply) reply = await serveStatic(dist, new URL(req.url, 'http://stand').pathname);
        const head = { 'Cache-Control': 'no-store', ...(reply.headers || {}) };
        if (reply.raw !== undefined) {
          res.writeHead(reply.status, head).end(reply.raw);
          return;
        }
        if (reply.body === undefined) {
          res.writeHead(reply.status, head).end();
          return;
        }
        head['Content-Type'] ||= 'application/json; charset=utf-8';
        res.writeHead(reply.status, head).end(JSON.stringify(reply.body));
      });
    });
    return new Promise((done) => server.listen(port, '127.0.0.1', () => done(server)));
  }
  return { handle, listen };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [dist, port] = process.argv.slice(2);
  await createCabinetHttpStand().listen(dist, Number(port));
  console.log(`cabinet HTTP stand on http://127.0.0.1:${port}`);
}
