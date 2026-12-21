// Сквозные проверки приглашения жителя через адаптер кабинета (demo/application-api.ts):
// каждый сотрудник — отдельный демо-вход, идентичность и объект берутся из сессии. Менеджер
// выдаёт или отзывает приглашение → публичная страница читает то же хранилище ЛК.
import { unpackStoredKitState } from '../api/kit-lifecycle.ts';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { ApiError } from '../api/demo.ts';
import { createDemoApplicationApi } from '../demo/application-api.ts';
import { createDemoPublicLk } from './demo/public-lk.ts';
import { createResidentApi } from './resident-api.ts';
import { createResidentDemoClient, LK_DEMO_STORAGE_KEY } from './demo/resident-demo-client.ts';
import { addLifetime, invitationReasons } from './invitation-rules.ts';
import { qrMatrix } from './qr.ts';
import { invitationMatches, residentSearchText } from './registry-search.ts';
import { filterRegistryRows } from '../registry-view.ts';
import { absoluteLink, shareText } from './invite-share.ts';

const START = Date.parse('2026-12-08T12:00:00Z');
const MANAGER = { role: 'manager', actorId: 'manager' };
const MANAGER2 = { role: 'manager', actorId: 'manager2' };

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    keys: () => [...data.keys()],
    raw: () => [...data.values()].join('\n'),
  };
}

function world(extra = {}) {
  let now = START;
  let seq = 0;
  const random = (bytes) => {
    seq += 1;
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = (seq * 37 + i * 11 + 5) & 255;
  };
  const storage = memoryStorage();
  const options = { now: () => now, random, ...extra };
  const createLk = (s) => createDemoPublicLk(s, options);
  // Демо-входы сотрудников над одним хранилищем. input.actorId выбирает вход (как разные
  // окна браузера) и в команду не передаётся: адаптер берёт actorId и role из сессии.
  const sessions = new Map();
  async function login(actorId) {
    if (!sessions.has(actorId)) {
      const api = createDemoApplicationApi(storage, options);
      await api.switchDemoAccount({ actorId });
      sessions.set(actorId, api);
    }
    return sessions.get(actorId);
  }
  const lk = new Proxy(
    {},
    {
      get:
        (_, name) =>
        async ({ actorId = 'manager', ...input } = {}) => {
          delete input.role; // роль берётся из сессии демо-входа
          return (await login(actorId))[name]({ objectId: 'o1', ...input });
        },
    },
  );
  return {
    storage,
    lk,
    createLk,
    tick: (ms) => (now += ms),
    now: () => now,
    // Публичный клиент — отдельный экземпляр эмулятора над тем же хранилищем.
    resident: () =>
      createResidentApi({
        mode: 'demo',
        storage,
        createLk,
        latencyMs: 0,
        actionLatencyMs: 0,
        receiptFailure: () => false,
      }),
    mutateRow(id, patch) {
      const state = unpackStoredKitState(JSON.parse(storage.getItem(LK_DEMO_STORAGE_KEY)));
      Object.assign(
        state.rows.find((row) => row.id === id),
        patch,
      );
      storage.setItem(LK_DEMO_STORAGE_KEY, JSON.stringify(state));
    },
  };
}

const tokenOf = (view) => view.share.url.split('/').pop();
const revision = async (lk) => (await lk.getInvitationOverview()).revision;

async function issued(w, rowId = 'a6', lifetime = 'month') {
  await w.lk.takeResponsibleApartments({
    ...MANAGER,
    rowIds: [rowId],
    expectedRevision: await revision(w.lk),
  });
  return w.lk.issueApartmentInvitation({
    ...MANAGER,
    rowId,
    lifetime,
    expectedRevision: await revision(w.lk),
  });
}

test('приёмка: новая ссылка → публичное окно → отзыв менеджером → NP-11, получение заблокировано', async () => {
  const w = world();
  const view = await issued(w);
  assert.equal(view.status.key, 'active');
  assert.equal(view.status.label, 'Сформировано');
  const token = tokenOf(view);
  assert.match(token, /^[0-9a-f]{36}$/);
  assert.equal(view.share.url, `#/resident/${token}`);

  const resident = await w.resident();
  const page = await resident.getResidentPage(token);
  assert.equal(page.state, 'NP-30');
  assert.equal(page.apartment.number, '302');
  assert.equal(page.apartment.address, 'Демо-город, ул. Примерная, 1');
  assert.equal(page.manager.phone, '+7 900 000-00-01');
  assert.equal(page.invitationValidUntil, new Date(addLifetime('month', START)).toISOString());

  const confirmed = await resident.confirmResidentApartment(token);
  assert.equal(confirmed.state, 'NP-31');
  const receiptToken = confirmed.receipt.url.split('/').pop();
  assert.equal((await resident.getResidentReceipt(receiptToken)).state, 'ready');

  const revoked = await w.lk.revokeApartmentInvitation({
    ...MANAGER,
    rowId: 'a6',
    expectedRevision: await revision(w.lk),
  });
  assert.equal(revoked.status.key, 'revoked');
  assert.equal(revoked.canRevoke, false);

  // Повторное открытие той же ссылки и ссылки получения.
  const reopened = await (await w.resident()).getResidentPage(token);
  assert.equal(reopened.state, 'NP-11');
  assert.equal('receipt' in reopened, false);
  assert.equal((await resident.getResidentReceipt(receiptToken)).state, 'NP-11');
  assert.equal((await resident.loginResidentReceipt(receiptToken)).state, 'NP-11');
  assert.equal((await resident.receiveResidentHome(receiptToken)).state, 'NP-11');
  assert.equal((await resident.confirmResidentApartment(token)).state, 'NP-11');
  const row = (await w.lk.getRegistry()).rows.find((r) => r.id === 'a6');
  assert.equal(row.resident, undefined);

  // Одно хранилище: только общий ключ демо-состояния ЛК.
  assert.deepEqual(w.storage.keys(), [LK_DEMO_STORAGE_KEY]);
});

test('полный путь: подтверждение → вход в PWA → дом получен (NP-40), ЛК видит «Принято жителем»', async () => {
  const w = world();
  const token = tokenOf(await issued(w));
  const resident = await w.resident();
  const first = await resident.confirmResidentApartment(token);
  // Идемпотентность: повтор при действующей ссылке не создаёт новую.
  assert.equal((await resident.confirmResidentApartment(token)).receipt.url, first.receipt.url);
  const receiptToken = first.receipt.url.split('/').pop();
  // Без входа получить дом нельзя.
  const notLogged = await resident.receiveResidentHome(receiptToken);
  assert.equal(notLogged.authenticated, false);
  assert.equal((await resident.loginResidentReceipt(receiptToken)).authenticated, true);
  assert.equal((await resident.receiveResidentHome(receiptToken)).state, 'NP-40');
  assert.equal((await resident.getResidentPage(token)).state, 'NP-40');
  assert.equal((await resident.getResidentReceipt(receiptToken)).state, 'NP-40');

  const row = (await w.lk.getRegistry()).rows.find((r) => r.id === 'a6');
  assert.equal(row.resident, true);
  const stored = unpackStoredKitState(JSON.parse(w.storage.getItem(LK_DEMO_STORAGE_KEY))).rows.find(
    (r) => r.id === 'a6',
  );
  assert.deepEqual(stored.handoffReceipt, {
    receivedAt: stored.residentReceivedAt,
    responsibleName: 'Менеджер Демо',
    invitationIssuedAt: new Date(START).toISOString(),
  });
  const view = await w.lk.getApartmentInvitation({ ...MANAGER, rowId: 'a6' });
  assert.equal(view.status.key, 'accepted');
  assert.equal(view.handoff, 'archive');
  assert.equal(view.blocker.reason, 'ALREADY_RECEIVED');
  assert.equal(view.canRevoke, false);
  await assert.rejects(
    w.lk.revokeApartmentInvitation({
      ...MANAGER,
      rowId: 'a6',
      expectedRevision: await revision(w.lk),
    }),
    (e) => e.code === 'BLOCKED',
  );
  const { entries } = await w.lk.getResidentAudit(MANAGER);
  assert.deepEqual(
    entries.map((e) => e.text),
    [
      'Квартира 302 · Дом успешно получен в PWA (эмуляция)',
      'Квартира 302 · Адрес подтверждён; выдана ссылка получения дома на 10 минут (демо)',
      'Квартира 302 · Сформировано навигационное приглашение; срок месяц',
      'Менеджер Менеджер Демо взял квартир: 1',
    ],
  );
  assert.ok(!JSON.stringify(entries).includes(token));
  assert.ok(!JSON.stringify(entries).includes(receiptToken));
});

test('житель: «не моя квартира» → NP-12, менеджер видит отзыв и может выдать новое', async () => {
  const w = world();
  const token = tokenOf(await issued(w));
  const resident = await w.resident();
  const confirmed = await resident.confirmResidentApartment(token);
  const receiptToken = confirmed.receipt.url.split('/').pop();
  assert.equal((await resident.rejectResidentApartment(token)).state, 'NP-12');
  assert.equal((await resident.getResidentPage(token)).state, 'NP-12');
  // Ссылка получения аннулирована.
  assert.equal((await resident.getResidentReceipt(receiptToken)).state, 'NP-01');
  const view = await w.lk.getApartmentInvitation({ ...MANAGER, rowId: 'a6' });
  assert.equal(view.status.key, 'revoked');
  assert.equal(view.invitation.revokedByResident, true);
  assert.equal(view.handoff, 'inviteNeeded');
  const next = await w.lk.issueApartmentInvitation({
    ...MANAGER,
    rowId: 'a6',
    lifetime: 'week',
    replace: true,
    expectedRevision: view.revision,
  });
  const fresh = tokenOf(next);
  assert.notEqual(fresh, token);
  assert.equal((await resident.getResidentPage(fresh)).state, 'NP-30');
  // Старая ссылка после перевыпуска — «отозвано» без формулировки жителя.
  assert.equal((await resident.getResidentPage(token)).state, 'NP-11');
});

test('перевыпуск: прежняя ссылка и её ссылка получения перестают действовать', async () => {
  const w = world();
  const first = await issued(w);
  const old = tokenOf(first);
  const resident = await w.resident();
  const receiptToken = (await resident.confirmResidentApartment(old)).receipt.url.split('/').pop();
  await assert.rejects(
    w.lk.issueApartmentInvitation({
      ...MANAGER,
      rowId: 'a6',
      lifetime: 'year',
      expectedRevision: await revision(w.lk),
    }),
    (e) => e.code === 'CONFLICT',
  );
  const next = await w.lk.issueApartmentInvitation({
    ...MANAGER,
    rowId: 'a6',
    lifetime: 'year',
    replace: true,
    expectedRevision: await revision(w.lk),
  });
  assert.equal((await resident.getResidentPage(old)).state, 'NP-11');
  assert.equal((await resident.getResidentReceipt(receiptToken)).state, 'NP-01');
  assert.equal((await resident.getResidentPage(tokenOf(next))).state, 'NP-30');
  assert.equal(next.invitation.lifetime, 'year');
});

test('сроки: ссылка получения 10 минут (NP-32 → новая), приглашение истекает (NP-10)', async () => {
  const w = world();
  const token = tokenOf(await issued(w, 'a6', 'week'));
  const resident = await w.resident();
  const first = await resident.confirmResidentApartment(token);
  assert.equal(first.receipt.validUntil, new Date(START + 10 * 60000).toISOString());
  w.tick(10 * 60000);
  assert.equal((await resident.getResidentPage(token)).state, 'NP-32');
  const oldReceipt = first.receipt.url.split('/').pop();
  assert.equal((await resident.getResidentReceipt(oldReceipt)).state, 'receipt-expired');
  const second = await resident.confirmResidentApartment(token);
  assert.equal(second.state, 'NP-31');
  assert.notEqual(second.receipt.url, first.receipt.url);
  w.tick(7 * 86400000);
  const expired = await resident.getResidentPage(token);
  assert.equal(expired.state, 'NP-10');
  assert.equal(expired.invitationValidUntil, new Date(addLifetime('week', START)).toISOString());
  const view = await w.lk.getApartmentInvitation({ ...MANAGER, rowId: 'a6' });
  assert.equal(view.status.key, 'expired');
  assert.equal(view.usable, false);
});

test('работы по квартире: NP-20 на странице и в PWA, «Приостановлено · сервис» в ЛК', async () => {
  const w = world();
  const token = tokenOf(await issued(w));
  const resident = await w.resident();
  const receiptToken = (await resident.confirmResidentApartment(token)).receipt.url
    .split('/')
    .pop();
  w.mutateRow('a6', { service: true }); // legacy-признак без заявки — fail closed
  const page = await resident.getResidentPage(token);
  assert.equal(page.state, 'NP-20');
  assert.equal(page.pollAfter, 60);
  const receipt = await resident.getResidentReceipt(receiptToken);
  assert.equal(receipt.state, 'NP-20');
  assert.equal(receipt.invitationUrl, `#/resident/${token}`);
  assert.equal((await resident.receiveResidentHome(receiptToken)).state, 'NP-20');
  assert.equal((await resident.rejectResidentApartment(token)).state, 'NP-20');
  const view = await w.lk.getApartmentInvitation({ ...MANAGER, rowId: 'a6' });
  assert.equal(view.status.key, 'suspended_service');
  assert.equal(view.blocker.reason, 'SERVICE_OPEN');
  w.mutateRow('a6', { service: false });
  assert.equal((await resident.getResidentPage(token)).state, 'NP-31');
});

test('сервис UC-18: начатый сервис из state.services блокирует выдачу и приостанавливает ссылку', async () => {
  // Без подстановок: правило владельца сервиса serviceOpenInState (shipments_service).
  const w = world();
  const token = tokenOf(await issued(w));
  const setServices = (services) => {
    const state = unpackStoredKitState(JSON.parse(w.storage.getItem(LK_DEMO_STORAGE_KEY)));
    state.services = [
      ...(state.services || []).filter((item) => item.id !== 'SRV-900'),
      ...services,
    ];
    w.storage.setItem(LK_DEMO_STORAGE_KEY, JSON.stringify(state));
  };
  // Р-131: заявок нет – сервис сразу «Работы начаты».
  const request = { id: 'SRV-900', apt: 'a6', kind: 'request', status: 'Работы начаты' };
  setServices([request]);
  const resident = await w.resident();
  assert.equal((await resident.getResidentPage(token)).state, 'NP-20');
  let view = await w.lk.getApartmentInvitation({ ...MANAGER, rowId: 'a6' });
  assert.equal(view.status.label, 'Приостановлено · сервис');
  assert.equal(view.blocker.message, 'Сначала завершите сервис');
  assert.equal(view.serviceOpen, true);
  // developerHandoffState: вкладка «Сервис» реестра застройщика.
  assert.equal(view.handoff, 'service');
  await assert.rejects(
    w.lk.issueApartmentInvitation({
      ...MANAGER,
      rowId: 'a6',
      lifetime: 'month',
      expectedRevision: await revision(w.lk),
    }),
    (error) => error.code === 'BLOCKED' && error.reason === 'SERVICE_OPEN',
  );
  setServices([{ ...request, status: 'Завершена' }]);
  view = await w.lk.getApartmentInvitation({ ...MANAGER, rowId: 'a6' });
  assert.equal(view.blocker, null);
  assert.equal(view.status.key, 'active');
  assert.equal(view.handoff, 'inviteWaiting');
  assert.equal((await resident.getResidentPage(token)).state, 'NP-30');
});

test('поиск реестра: статус приглашения и ответственный, без ссылок даже у владельца', async () => {
  const w = world();
  const view = await issued(w);
  const token = tokenOf(view);
  for (const actorId of ['manager', 'manager2', 'admin']) {
    const overview = await w.lk.getInvitationOverview({ actorId });
    assert.ok(!JSON.stringify(overview).includes(token), `обзор ${actorId} без токена`);
    const byRow = new Map(overview.rows.map((item) => [item.rowId, item]));
    const rows = overview.rows.map((item) => ({ id: item.rowId, number: item.number }));
    const search = (query) =>
      filterRegistryRows(rows, {
        query,
        searchExtra: (row) => residentSearchText(byRow.get(row.id)),
      }).map((row) => row.number);
    // Подстрока, как в прототипе: «Сформировано» входит и в «Не сформировано».
    assert.deepEqual(search('Сформировано').sort(), ['302', '303', '501']);
    assert.deepEqual(search('не сформировано').sort(), ['303', '501']);
    assert.deepEqual(search('принято жителем'), ['401']);
    assert.deepEqual(search('менеджер демо'), ['302']);
    const free = overview.rows.find((item) => item.number === '501');
    assert.equal(residentSearchText(free), 'Не сформировано Не назначен');
    assert.deepEqual(search(token), []);
    assert.deepEqual(search(token.slice(0, 8)), []);
    assert.equal(invitationMatches(byRow.get('a6'), 'active'), true);
    assert.equal(invitationMatches(byRow.get('a6'), 'none'), false);
  }
  // Ссылку отдаёт только карточка владельцу.
  assert.equal(tokenOf(await w.lk.getApartmentInvitation({ ...MANAGER, rowId: 'a6' })), token);
  assert.equal((await w.lk.getApartmentInvitation({ ...MANAGER2, rowId: 'a6' })).share, undefined);
  // Приостановка сервисом попадает в фильтр suspended.
  w.mutateRow('a6', { service: true });
  const suspended = (await w.lk.getInvitationOverview({})).rows.find((item) => item.rowId === 'a6');
  assert.equal(invitationMatches(suspended, 'suspended'), true);
  assert.match(residentSearchText(suspended), /Приостановлено · сервис/);
});

test('права: inviteBlocker прототипа — порядок и формулировки', async () => {
  const w = world();
  await assert.rejects(
    w.lk.getApartmentInvitation({ role: 'engineer', actorId: 'engineer', rowId: 'a6' }),
    (e) => e.code === 'FORBIDDEN',
  );
  const before = await w.lk.getApartmentInvitation({ ...MANAGER, rowId: 'a6' });
  assert.equal(before.blocker.reason, 'TAKE_APARTMENT_FIRST');
  assert.equal(before.blocker.message, invitationReasons.TAKE_APARTMENT_FIRST);
  assert.equal(before.canTake, true);
  // developerHandoffState зависит от смотрящего: свободная квартира у менеджера — «Передача заблокирована».
  assert.equal(before.handoff, 'blocked');
  const dev = await w.lk.getApartmentInvitation({ role: 'admin', actorId: 'admin', rowId: 'a6' });
  assert.equal(dev.blocker.message, 'Сначала назначьте ответственного менеджера');
  assert.equal(dev.handoff, 'blocked');
  await issued(w);
  const other = await w.lk.getApartmentInvitation({ ...MANAGER2, rowId: 'a6' });
  assert.equal(
    other.blocker.message,
    'Приглашениями квартиры управляет ответственный менеджер: Менеджер Демо',
  );
  assert.equal(other.handoff, 'blocked');
  assert.equal(
    (await w.lk.getApartmentInvitation({ ...MANAGER, rowId: 'a6' })).handoff,
    'inviteWaiting',
  );
  // Чужой менеджер не видит ссылку и не может отозвать.
  assert.equal(other.share, undefined);
  assert.equal(other.canRevoke, false);
  await assert.rejects(
    w.lk.revokeApartmentInvitation({
      ...MANAGER2,
      rowId: 'a6',
      expectedRevision: await revision(w.lk),
    }),
    (e) => e.code === 'FORBIDDEN',
  );
  const taken = await w.lk.takeResponsibleApartments({
    ...MANAGER2,
    rowIds: ['a6'],
    expectedRevision: await revision(w.lk),
  });
  assert.deepEqual(taken.changedIds, []);
  // Не отгружен: взять нельзя → «Сначала возьмите квартиру себе».
  const notShipped = await w.lk.getApartmentInvitation({ ...MANAGER, rowId: 'a1' });
  assert.equal(notShipped.canTake, false);
  // Администратор назначает ответственного; сервис блокирует выдачу.
  await w.lk.assignResponsibleManager({
    role: 'admin',
    actorId: 'admin',
    rowIds: ['a9'],
    managerId: 'manager2',
    expectedRevision: await revision(w.lk),
  });
  const service = await w.lk.getApartmentInvitation({ ...MANAGER2, rowId: 'a9' });
  assert.equal(service.blocker.reason, 'SERVICE_OPEN');
  await assert.rejects(
    w.lk.issueApartmentInvitation({
      ...MANAGER2,
      rowId: 'a9',
      lifetime: 'month',
      expectedRevision: await revision(w.lk),
    }),
    (e) => e instanceof ApiError && e.code === 'BLOCKED' && e.reason === 'SERVICE_OPEN',
  );
  await assert.rejects(
    w.lk.issueApartmentInvitation({ ...MANAGER, rowId: 'a6', lifetime: 'forever', replace: true }),
    (e) => e.code === 'VALIDATION',
  );
  await assert.rejects(
    w.lk.revokeApartmentInvitation({ ...MANAGER, rowId: 'a6', expectedRevision: 0 }),
    (e) => e.code === 'CONFLICT',
  );
  // Команда без ревизии отклоняется.
  await assert.rejects(
    w.lk.revokeApartmentInvitation({ ...MANAGER, rowId: 'a6' }),
    (e) => e.code === 'VALIDATION',
  );
});

test('единая проверка владельца: смена ответственного, доступ к объекту, чужой объект', async () => {
  const w = world();
  const first = await issued(w);
  assert.ok(first.share);
  // Администратор переназначает квартиру: прежний менеджер сразу теряет ссылку и отзыв,
  // ссылка жителя продолжает действовать, житель видит контакты нового ответственного.
  const result = await w.lk.assignResponsibleManager({
    actorId: 'admin',
    rowIds: ['a6'],
    managerId: 'manager2',
    expectedRevision: await revision(w.lk),
  });
  assert.deepEqual(result.changedIds, ['a6']);
  const old = await w.lk.getApartmentInvitation({ ...MANAGER, rowId: 'a6' });
  assert.equal(old.share, undefined);
  assert.equal(old.blocker.reason, 'NOT_RESPONSIBLE');
  await assert.rejects(
    w.lk.revokeApartmentInvitation({
      ...MANAGER,
      rowId: 'a6',
      expectedRevision: await revision(w.lk),
    }),
    (e) => e.code === 'FORBIDDEN',
  );
  const mine = await w.lk.getApartmentInvitation({ ...MANAGER2, rowId: 'a6' });
  assert.equal(mine.share.url, first.share.url);
  assert.equal(mine.responsible.isMe, true);
  const page = await (await w.resident()).getResidentPage(tokenOf(first));
  assert.equal(page.state, 'NP-30');
  // У manager2 в профиле нет контактов для жителей: блок контактов не выводится.
  assert.equal(page.manager, null);
  // Повторное назначение того же менеджера ничего не меняет.
  const same = await w.lk.assignResponsibleManager({
    actorId: 'admin',
    rowIds: ['a6'],
    managerId: 'manager2',
    expectedRevision: await revision(w.lk),
  });
  assert.deepEqual(same.changedIds, []);
  // Менеджер не назначает, Администратор не берёт себе.
  await assert.rejects(
    w.lk.assignResponsibleManager({
      ...MANAGER2,
      rowIds: ['a6'],
      managerId: 'manager',
      expectedRevision: await revision(w.lk),
    }),
    (e) => e.code === 'FORBIDDEN',
  );
  await assert.rejects(
    w.lk.takeResponsibleApartments({
      actorId: 'admin',
      rowIds: ['a7'],
      expectedRevision: await revision(w.lk),
    }),
    (e) => e.code === 'FORBIDDEN',
  );
  // Квартира чужого объекта и объект без доступа недоступны.
  await assert.rejects(
    w.lk.getApartmentInvitation({ ...MANAGER2, rowId: 'a6', objectId: 'o2' }),
    (e) => e.code === 'NOT_FOUND',
  );
  // Отзыв доступа к объекту: ответственный остаётся в строке, но команды ему недоступны.
  const state = unpackStoredKitState(JSON.parse(w.storage.getItem(LK_DEMO_STORAGE_KEY)));
  state.people.find((p) => p.id === 'manager2').objects = [];
  w.storage.setItem(LK_DEMO_STORAGE_KEY, JSON.stringify(state));
  await assert.rejects(
    w.lk.getApartmentInvitation({ ...MANAGER2, rowId: 'a6' }),
    (e) => e.code === 'NOT_FOUND' || e.code === 'FORBIDDEN',
  );
  const seen = await w.lk.getApartmentInvitation({ actorId: 'admin', rowId: 'a6' });
  assert.equal(seen.responsible.name, 'Менеджер Демо 2');
  const overview = await w.lk.getInvitationOverview({ actorId: 'admin' });
  assert.deepEqual(
    overview.managers.map((m) => m.id),
    ['manager'],
  );
});

test('публичный ответ: только поля контракта, без токенов, id и персональных данных', async () => {
  const w = world();
  const token = tokenOf(await issued(w));
  const resident = await w.resident();
  await resident.confirmResidentApartment(token);
  const pages = [await resident.getResidentPage(token)];
  // Сырой ответ эмулятора — тоже только контракт (до проекции на клиенте).
  pages.push(await w.createLk(w.storage).getResidentPage({ token }));
  for (const page of pages) {
    const text = JSON.stringify(page);
    for (const secret of [token, 'a6', 'inv-', 'manager2', '"id"', 'responsible', 'revision']) {
      assert.ok(!text.includes(secret), secret);
    }
    assert.deepEqual(Object.keys(page).sort(), [
      'apartment',
      'invitationValidUntil',
      'manager',
      'receipt',
      'state',
      'timeZone',
    ]);
  }
  // Реестр сотрудника не содержит токенов приглашений.
  const registry = JSON.stringify(await w.lk.getRegistry());
  assert.ok(!registry.includes(token));
  // Публичный клиент не предоставляет команд сотрудника.
  assert.deepEqual(Object.keys(resident).sort(), [
    'confirmResidentApartment',
    'getResidentPage',
    'getResidentReceipt',
    'loginResidentReceipt',
    'mode',
    'receiveResidentHome',
    'rejectResidentApartment',
    'storageKey',
  ]);
  assert.throws(
    () => createResidentDemoClient({}),
    (e) => e.code === 'CONFIG',
  );
});

test('перебор токенов ограничен (NP-52), неизвестный и короткий код — NP-01', async () => {
  const w = world();
  const token = tokenOf(await issued(w));
  const resident = await w.resident();
  assert.deepEqual(await resident.getResidentPage('ABC234'), { state: 'NP-01' });
  for (let i = 0; i < 2; i += 1) {
    assert.deepEqual(
      await resident.getResidentPage(`${String(i).padStart(2, '0')}${'0'.repeat(34)}`),
      {
        state: 'NP-01',
      },
    );
  }
  await assert.rejects(
    resident.getResidentPage(token),
    (e) => e.code === 'RATE_LIMITED' && e.retryAfter === 600,
  );
  w.tick(60001);
  const reopened = await w.resident();
  await assert.rejects(
    reopened.getResidentPage(token),
    (e) => e.code === 'RATE_LIMITED' && e.retryAfter === 540,
  );
  w.tick(540000);
  assert.equal((await resident.getResidentPage(token)).state, 'NP-30');
});

test('контакты застройщика: сохраняет только его РП; при снятии менеджера ссылка и срок не меняются', async () => {
  const w = world(),
    first = await issued(w),
    token = tokenOf(first),
    publicApi = await w.resident();
  const contact = { phone: '+' + '7' + '0'.repeat(10), email: '', hours: 'По будням' };
  const write = async (actorId) =>
    w.lk.updateOrganizationContact({ actorId, ...contact, expectedRevision: await revision(w.lk) });
  await assert.rejects(write('manager'), { code: 'FORBIDDEN' });
  await assert.rejects(write('rp'), { code: 'FORBIDDEN' });
  await write('admin');
  const before = await publicApi.getResidentPage(token);
  assert.notEqual(before.manager.phone, contact.phone);
  await w.lk.assignResponsibleManager({
    actorId: 'admin',
    rowIds: ['a6'],
    managerId: null,
    expectedRevision: await revision(w.lk),
  });
  const after = await publicApi.getResidentPage(token);
  assert.equal(after.invitationValidUntil, before.invitationValidUntil);
  assert.equal(after.manager.kind, 'organization');
  assert.equal(after.manager.phone, contact.phone);
  const other = await publicApi.getResidentPage('0'.repeat(35));
  assert.deepEqual(other, { state: 'NP-01' });
});

test('демо-отказ УД при выдаче ссылки → NP-35 с безопасным кодом, приглашение не меняется', async () => {
  const w = world();
  const token = tokenOf(await issued(w));
  const resident = createResidentDemoClient(w.createLk(w.storage), {
    latencyMs: 0,
    actionLatencyMs: 0,
    receiptFailure: () => true,
  });
  await assert.rejects(
    resident.confirmResidentApartment(token),
    (e) => e.code === 'RECEIPT_UNAVAILABLE' && /^UD-[0-9A-F]{6}$/.test(e.supportCode),
  );
  assert.equal((await resident.getResidentPage(token)).state, 'NP-30');
});

test('сброс демоданных удаляет приглашения вместе с реестром', async () => {
  const w = world();
  const token = tokenOf(await issued(w));
  await w.lk.resetDemo();
  assert.equal((await (await w.resident()).getResidentPage(token)).state, 'NP-01');
});

test('материалы приглашения: текст прототипа и QR по абсолютной ссылке', async () => {
  const w = world();
  const view = await issued(w);
  const link = absoluteLink(view.share.url, 'https://demo.example/app/#/');
  assert.equal(link, `https://demo.example/app/#/resident/${tokenOf(view)}`);
  globalThis.location = { href: 'https://demo.example/app/' };
  try {
    const text = shareText(view);
    assert.match(text, /^Ваш умный дом\n\nДемо-город, ул. Примерная, 1\nКвартира 302\n\n/);
    assert.ok(text.includes(`https://demo.example/app/#/resident/${tokenOf(view)}`));
    assert.match(text, /Действует до 08\.01\.2027, 15:00:00\.$/);
  } finally {
    delete globalThis.location;
  }
  const q = qrMatrix(link);
  assert.equal(q.size, 17 + 4 * q.version);
});

test('изоляция: публичные модули не подключают реестр, сессию сотрудника и платформу УД', () => {
  const pub = [
    'ResidentApp.jsx',
    'view.ts',
    'contract.ts',
    'route.ts',
    'http-resident-api.ts',
    'resident-api.ts',
    'qr.ts',
    'demo/PwaReceive.jsx',
    'demo/resident-demo-client.ts',
  ];
  const allowed = new Set([
    'react',
    '@salutejs/sdds-serv',
    '../build-mode.ts',
    './contract.ts',
    '../contract.ts',
    './route.ts',
    './view.ts',
    '../view.ts',
    './qr.ts',
    // QR-кодер: сторонняя библиотека без изменений (MIT), только в qr.ts.
    '../vendor/qrcode-generator/qrcode.mjs',
    '../vendor/qrcode-generator/qrcode_UTF8.mjs',
    './resident-api.ts',
    '../resident-api.ts',
    '../ResidentApp.jsx',
    './http-resident-api.ts',
    './demo/resident-demo-client.ts',
    './resident.css',
    // Общий стиль опасных действий: зависит только от SDDS и своего CSS.
    '../DangerButton.jsx',
    // Единственная связь с эмулятором ЛК: динамический импорт только в демо-ветке.
    './demo/public-lk.ts',
  ]);
  for (const file of pub) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    const specifiers = [...source.matchAll(/(?:from|import\()\s*'([^']+)'/g)].map((m) => m[1]);
    for (const spec of specifiers) assert.ok(allowed.has(spec), `${file}: ${spec}`);
    if (source.includes("'./demo/public-lk.ts'")) {
      assert.equal(file, 'resident-api.ts');
      assert.match(source, /import\('\.\/demo\/public-lk\.ts'\)/);
    }
    const code = source.replace(/\/\/.*$/gm, '');
    assert.ok(!/actorId|session(?!Storage)|expectedRevision/i.test(code), `${file}: актор/сессия`);
    assert.ok(!/role:\s*'(?:manager|engineer|rp|admin|tech)'/.test(code), `${file}: роль`);
  }
  const all = [
    ...readdirSync(new URL('./', import.meta.url)).filter((f) => /\.(mjs|ts|jsx)$/.test(f)),
    ...readdirSync(new URL('./demo/', import.meta.url)).map((f) => `demo/${f}`),
  ].filter((f) => !f.endsWith('.test.mjs'));
  for (const file of all) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.ok(!/console\./.test(source), `${file}: журналирование запрещено (токен)`);
    assert.ok(!/localStorage\.getItem/.test(source), `${file}: прямое чтение хранилища`);
  }
});

test('архив у жителя: «Взять себе» и назначение ответственного отклоняются сервером целиком', async () => {
  const w = world();
  const before = await revision(w.lk);
  await assert.rejects(
    w.lk.takeResponsibleApartments({ ...MANAGER, rowIds: ['a6', 'a7'], expectedRevision: before }),
    (e) => e.code === 'FORBIDDEN' && e.message === 'Проект принят жителем. Изменения запрещены.',
  );
  await assert.rejects(
    w.lk.assignResponsibleManager({
      role: 'admin',
      actorId: 'admin',
      rowIds: ['a7'],
      managerId: 'manager2',
      expectedRevision: before,
    }),
    (e) => e.code === 'FORBIDDEN',
  );
  // Ничего не записано: ревизия та же, a6 по-прежнему свободна.
  assert.equal(await revision(w.lk), before);
  assert.equal((await w.lk.getApartmentInvitation({ ...MANAGER, rowId: 'a6' })).canTake, true);
});

test('DTO сотрудника: явный scope ответа и строки; у квартиры жителя take/assign недоступны', async () => {
  const w = world();
  const overview = await w.lk.getInvitationOverview(MANAGER);
  assert.equal(overview.role, 'manager');
  assert.equal(overview.actorId, MANAGER.actorId);
  assert.equal(typeof overview.objectId, 'string');
  assert.ok(overview.rows.length > 0);
  for (const row of overview.rows) {
    assert.equal(row.objectId, overview.objectId);
    assert.equal('share' in row, false);
  }
  const archived = overview.rows.find((row) => row.rowId === 'a7');
  assert.equal(archived.handoff, 'archive');
  assert.equal(archived.canTake, false);
  const card = await w.lk.getApartmentInvitation({ ...MANAGER, rowId: 'a6' });
  assert.deepEqual(
    [card.objectId, card.actorId, card.role],
    [overview.objectId, MANAGER.actorId, 'manager'],
  );
  const dev = await w.lk.getInvitationOverview({ role: 'admin', actorId: 'admin' });
  assert.equal(dev.role, 'admin');
  assert.equal(dev.rows.find((row) => row.rowId === 'a7').canAssign, false);
  assert.equal(dev.rows.find((row) => row.rowId === 'a6').canAssign, true);
});
