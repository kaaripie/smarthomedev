import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoApplicationApi } from './demo/application-api.ts';
import { createRegistryReader } from './registry-reader.ts';
import { projectionLag } from './registry-view.ts';
import { developerTabMatches } from './resident/developer-tabs.ts';
import { createDemoPublicLk } from './resident/demo/public-lk.ts';
import { createResidentApi } from './resident/resident-api.ts';

const session = { actorId: 'manager', role: 'manager' };
const reg = (revision, s = session) => ({ revision, rows: [], session: s });

// Управляемые ответы: каждый fetch возвращает обещание, которое тест разрешает сам.
function deferredFetch() {
  const pending = [],
    failures = [];
  const fetch = () =>
    new Promise((resolve, reject) => {
      pending.push(resolve);
      failures.push(reject);
    });
  return { fetch, pending, failures };
}

function reader(fetch, active = () => true) {
  const applied = [];
  const r = createRegistryReader(fetch, {
    isActive: active,
    apply: (next, mode) => applied.push([next.revision, mode]),
  });
  return { r, applied };
}

test('поздний ответ раньше начатого чтения не применяется (последний побеждает)', async () => {
  const { fetch, pending } = deferredFetch();
  const { r, applied } = reader(fetch);
  const first = r.read();
  const second = r.read({ passive: false });
  pending[1](reg(5));
  assert.equal(await second, 'identity');
  pending[0](reg(4));
  assert.equal(await first, 'stale');
  assert.deepEqual(applied, [[5, 'identity']]);
});

test('команда после начатого пассивного чтения: пассивный ответ не затирает результат', async () => {
  const { fetch, pending } = deferredFetch();
  const { r, applied } = reader(fetch);
  const boot = r.read();
  pending[0](reg(1));
  await boot;
  const passive = r.read({ passive: true });
  const command = r.read();
  pending[1](reg(1));
  pending[2](reg(2));
  assert.equal(await command, 'full');
  assert.equal(await passive, 'stale');
  assert.deepEqual(applied, [
    [1, 'identity'],
    [2, 'full'],
  ]);
});

test('пассивное чтение: та же сессия, ревизия не меньше; роль и уведомления не трогает', async () => {
  let next = reg(3);
  const { r, applied } = reader(async () => next);
  assert.equal(await r.read({ passive: true }), 'ignored', 'до первого полного чтения');
  assert.equal(await r.read(), 'identity');
  next = reg(2);
  assert.equal(await r.read({ passive: true }), 'ignored', 'меньшая ревизия');
  next = reg(3, { actorId: 'dev', role: 'dev' });
  assert.equal(await r.read({ passive: true }), 'ignored', 'другая роль');
  next = reg(4);
  assert.equal(await r.read({ passive: true }), 'passive');
  next = reg(4);
  assert.equal(await r.read({ passive: true }), 'passive', 'та же ревизия — без отката');
  assert.deepEqual(
    applied.map(([, mode]) => mode),
    ['identity', 'passive', 'passive'],
  );
});

test('forget (AUTH_REQUIRED): ни поздний, ни новый пассивный ответ не восстанавливают реестр', async () => {
  const { fetch, pending } = deferredFetch();
  const { r, applied } = reader(fetch);
  const boot = r.read();
  pending[0](reg(7));
  assert.equal(await boot, 'identity');
  const delayed = r.read({ passive: true });
  r.forget();
  pending[1](reg(7));
  assert.equal(await delayed, 'stale', 'начатое до forget пассивное чтение');
  const fresh = r.read({ passive: true });
  pending[2](reg(8));
  assert.equal(await fresh, 'ignored', 'новое пассивное после forget');
  const full = r.read();
  pending[3](reg(8));
  assert.equal(await full, 'identity', 'полное чтение восстанавливает легально');
  const after = r.read({ passive: true });
  pending[4](reg(9));
  assert.equal(await after, 'passive');
  assert.deepEqual(applied, [
    [7, 'identity'],
    [8, 'identity'],
    [9, 'passive'],
  ]);
});

test('stop: ответы начатых чтений после размонтирования не применяются', async () => {
  const { fetch, pending } = deferredFetch();
  const { r, applied } = reader(fetch);
  const p = r.read();
  r.stop();
  pending[0](reg(1));
  assert.equal(await p, 'stale');
  let active = false;
  const { r: r2, applied: applied2 } = reader(
    async () => reg(1),
    () => active,
  );
  assert.equal(await r2.read(), 'stale');
  active = true;
  assert.equal(await r2.read(), 'identity');
  assert.deepEqual(applied, []);
  assert.deepEqual(applied2, [[1, 'identity']]);
});

test('projectionLag: общий счётчик (демо) — дочитываем отстающую проекцию, без повторов', () => {
  assert.equal(projectionLag(5, 5, {}, true), null);
  assert.equal(projectionLag(5, 7, {}, true), 'registry');
  assert.equal(projectionLag(5, 7, { registry: 7 }, true), null, 'повтор для той же цели');
  assert.equal(projectionLag(5, 8, { registry: 7 }, true), 'registry');
  assert.equal(projectionLag(9, 7, {}, true), 'overview');
  assert.equal(projectionLag(9, 7, { overview: 9 }, true), null);
  for (const [a, b] of [
    [undefined, 3],
    [3, undefined],
    [3, '4'],
    [Number.NaN, 4],
  ]) {
    assert.equal(projectionLag(a, b, {}, true), null);
  }
});

test('projectionLag: без общего счётчика (HTTP) числа endpoints не сравниваются', () => {
  assert.equal(projectionLag(1, 100, {}, false), null, 'первое наблюдение');
  assert.equal(projectionLag(1, 100, { overviewSeen: 100 }, false), null);
  assert.equal(projectionLag(500, 100, { overviewSeen: 100 }, false), null);
  assert.equal(projectionLag(500, 101, { overviewSeen: 100 }, false), 'registry');
  assert.equal(projectionLag(500, undefined, { overviewSeen: 100 }, false), null);
});

// UC-20 в демо: житель получил дом (NP-40) из соседнего окна. Окно менеджера узнаёт об этом из
// обзора приглашений (onClose/опрос/storage), сведение по ревизии дочитывает реестр пассивно —
// «В работе» = 1 (501), 302 — во «У жителя», без явного «Обновить данные».
test('UC-20: обе проекции перечитаны по ревизии — «В работе (1)» и 302 «У жителя»', async () => {
  const data = new Map();
  const storage = {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
  let n = 0;
  const options = {
    now: () => Date.parse('2026-12-08T12:00:00Z'),
    random: (bytes) => {
      n += 1;
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = (n * 37 + i * 11 + 5) & 255;
    },
  };
  const manager = createDemoApplicationApi(storage, options);
  await manager.switchDemoAccount({ actorId: 'manager' });
  const objectId = 'o1';
  let registry = null;
  const r = createRegistryReader(() => manager.getRegistry({ objectId }), {
    apply: (next) => {
      registry = next;
    },
  });
  await r.read();
  let overview = await manager.getInvitationOverview({ objectId });
  await manager.takeResponsibleApartments({
    objectId,
    rowIds: ['a6'],
    expectedRevision: overview.revision,
  });
  overview = await manager.getInvitationOverview({ objectId });
  await manager.issueApartmentInvitation({
    objectId,
    rowId: 'a6',
    lifetime: 'month',
    expectedRevision: overview.revision,
  });
  await r.read();
  const card = await manager.getApartmentInvitation({ objectId, rowId: 'a6' });
  const token = card.share.url.split('/').pop();
  const resident = await createResidentApi({
    mode: 'demo',
    storage,
    createLk: (st) => createDemoPublicLk(st, options),
    latencyMs: 0,
    actionLatencyMs: 0,
    receiptFailure: () => false,
  });
  const receipt = (await resident.confirmResidentApartment(token)).receipt.url.split('/').pop();
  await resident.loginResidentReceipt(receipt);
  assert.equal((await resident.receiveResidentHome(receipt)).state, 'NP-40');

  const tabs = (rows, views) => {
    const count = (tab) =>
      rows.filter((a) => developerTabMatches(a, tab, views.get(a.id))).map((a) => a.number);
    return { work: count('work'), archive: count('archive') };
  };
  const viewsOf = (o) => new Map(o.rows.map((v) => [v.rowId, v]));
  // Проекция обзора перечитана (onClose), реестр ещё прежний — та самая рассинхронизация.
  overview = await manager.getInvitationOverview({ objectId });
  const before = tabs(registry.rows, viewsOf(overview));
  assert.deepEqual(before.work.sort(), ['302', '303', '501']);
  const seen = {};
  assert.equal(projectionLag(registry.revision, overview.revision, seen, true), 'registry');
  seen.registry = overview.revision;
  assert.equal(await r.read({ passive: true }), 'passive');
  assert.equal(registry.revision, overview.revision);
  assert.equal(projectionLag(registry.revision, overview.revision, seen, true), null);
  const after = tabs(registry.rows, viewsOf(overview));
  assert.deepEqual(after.work.sort(), ['303', '501']);
  assert.deepEqual(after.archive.sort(), ['302', '401']);
  assert.equal(registry.rows.find((a) => a.id === 'a6').resident, true);
});

test('ошибки: новейшее чтение получает ошибку (AUTH_REQUIRED), устаревшая ошибка — нет', async () => {
  const { fetch, pending, failures } = deferredFetch();
  const { r, applied } = reader(fetch);
  const boot = r.read();
  pending[0](reg(1));
  await boot;
  const auth = Object.assign(new Error('Требуется вход'), { code: 'AUTH_REQUIRED' });
  const latest = r.read({ passive: true });
  failures[1](auth);
  await assert.rejects(latest, (e) => e === auth, 'новейшее пассивное: отказ виден');
  const old = r.read({ passive: true });
  const newer = r.read();
  pending[3](reg(2));
  assert.equal(await newer, 'full');
  failures[2](auth);
  assert.equal(await old, 'stale', 'устаревшая ошибка не закрывает успешное новое чтение');
  assert.deepEqual(applied, [
    [1, 'identity'],
    [2, 'full'],
  ]);
});
