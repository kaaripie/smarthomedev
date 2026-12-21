// Контракт ответов getInvitationOverview/getApartmentInvitation для сотрудника застройщика
// (staff-invitation-contract): точная форма, область ответа и семантика ролей, плюс шов
// HTTP-клиента ЛК (ответ вне контракта → CONTRACT). Оракул — openResidentInvite/inviteBlocker/
// inviteOwner/usableInvitation v8.12 и producer resident/invitation-methods.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoApplicationApi } from '../demo/application-api.ts';
import { createDemoPublicLk } from '../resident/demo/public-lk.ts';
import { createResidentApi } from '../resident/resident-api.ts';
import { createHttpApplicationApi } from './http-application.ts';
import { staffInvitationResponseMatches as matches } from './staff-invitation-contract.ts';

const START = Date.parse('2026-12-08T12:00:00Z');
const OBJECT = 'o1';

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}

function world() {
  let seq = 0;
  const random = (bytes) => {
    seq += 1;
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = (seq * 37 + i * 11 + 5) & 255;
  };
  const storage = memoryStorage();
  const options = { now: () => START, random };
  const sessions = new Map();
  const login = async (actorId) => {
    if (!sessions.has(actorId)) {
      const api = createDemoApplicationApi(storage, options);
      await api.switchDemoAccount({ actorId });
      sessions.set(actorId, api);
    }
    return sessions.get(actorId);
  };
  // Публичный клиент жителя (UC-20) над тем же хранилищем ЛК.
  login.resident = () =>
    createResidentApi({
      mode: 'demo',
      storage,
      createLk: (st) => createDemoPublicLk(st, options),
      latencyMs: 0,
      actionLatencyMs: 0,
      receiptFailure: () => false,
    });
  return login;
}

const session = (actorId, role = actorId.replace(/\d+$/, '')) => ({ actorId, role });

// Область ответа (objectId/actorId/role и objectId строк) добавляет producer resident в своей
// дельте; до неё тест дополняет её здесь тем же правилом (из сессии), а также правку resident
// «canTake/canAssign = false у квартиры жителя». Если producer уже отдаёт поле — оно не трогается.
function scoped(result, s) {
  const row = (view) => ({
    ...(Object.hasOwn(view, 'objectId') ? {} : { objectId: OBJECT }),
    ...view,
    ...(view.status?.key === 'accepted' && { canTake: false, canAssign: false }),
  });
  const top = {
    ...(Object.hasOwn(result, 'objectId') ? {} : { objectId: OBJECT }),
    ...(Object.hasOwn(result, 'actorId') ? {} : { actorId: s.actorId }),
    ...(Object.hasOwn(result, 'role') ? {} : { role: s.role }),
  };
  return Array.isArray(result.rows)
    ? { ...top, ...result, rows: result.rows.map(row) }
    : row({ ...top, ...result });
}

async function seeded() {
  const login = world();
  const manager = await login('manager');
  const overview0 = await manager.getInvitationOverview({ objectId: OBJECT });
  await manager.takeResponsibleApartments({
    objectId: OBJECT,
    rowIds: ['a6'],
    expectedRevision: overview0.revision,
  });
  const { revision } = await manager.getInvitationOverview({ objectId: OBJECT });
  await manager.issueApartmentInvitation({
    objectId: OBJECT,
    rowId: 'a6',
    lifetime: 'month',
    expectedRevision: revision,
  });
  const read = async (actorId, name, extra = {}) => {
    const api = await login(actorId);
    const payload = { objectId: OBJECT, ...extra };
    return { payload, result: scoped(await api[name](payload), session(actorId)) };
  };
  return { login, read };
}

// UC-20: житель получает дом по ссылке владельца (квартира 302, a6).
async function received() {
  const ctx = await seeded();
  const owner = await ctx.read('manager', 'getApartmentInvitation', { rowId: 'a6' });
  const token = owner.result.share.url.split('/').pop();
  const resident = await ctx.login.resident();
  const receipt = (await resident.confirmResidentApartment(token)).receipt.url.split('/').pop();
  await resident.loginResidentReceipt(receipt);
  assert.equal((await resident.receiveResidentHome(receipt)).state, 'NP-40');
  return ctx;
}

const clone = (v) => structuredClone(v);
const ok = (name, { result, payload }, s) => assert.equal(matches(name, result, payload, s), true);
const bad = (name, result, payload, s, why) =>
  assert.equal(matches(name, result, payload, s), false, why);

test('валидные ответы producer для менеджера, второго менеджера и Администратора', async () => {
  const { read } = await seeded();
  for (const actorId of ['manager', 'manager2', 'admin']) {
    const s = session(actorId);
    const overview = await read(actorId, 'getInvitationOverview');
    ok('getInvitationOverview', overview, s);
    assert.ok(overview.result.rows.length > 0);
    for (const row of overview.result.rows) assert.equal(row.share, undefined);
    const card = await read(actorId, 'getApartmentInvitation', { rowId: 'a6' });
    ok('getApartmentInvitation', card, s);
    // Ссылка — только ответственному менеджеру (inviteOwner).
    assert.equal(Boolean(card.result.share), actorId === 'manager', actorId);
  }
});

test('пустой объект: rows [] — валиден; прочие имена шов не затрагивает', () => {
  const s = session('admin');
  const result = {
    objectId: OBJECT,
    actorId: 'admin',
    role: 'admin',
    revision: 0,
    lifetimes: { week: 'Неделя', month: 'Месяц', halfyear: 'Полгода', year: 'Год' },
    managers: [],
    myContactsMissing: false,
    rows: [],
  };
  assert.equal(matches('getInvitationOverview', result, { objectId: OBJECT }, s), true);
  assert.equal(matches('getRegistry', { anything: 1 }, {}, s), true);
});

test('область ответа: чужие объект, актор, роль, квартира и внутренние роли — отказ', async () => {
  const { read } = await seeded();
  const s = session('manager');
  const overview = await read('manager', 'getInvitationOverview');
  const card = await read('manager', 'getApartmentInvitation', { rowId: 'a6' });
  for (const [key, value] of [
    ['objectId', 'o2'],
    ['actorId', 'manager2'],
    ['role', 'admin'],
  ]) {
    bad('getInvitationOverview', { ...overview.result, [key]: value }, overview.payload, s, key);
    bad('getApartmentInvitation', { ...card.result, [key]: value }, card.payload, s, key);
  }
  const foreignRow = clone(overview.result);
  foreignRow.rows[0].objectId = 'o2';
  bad('getInvitationOverview', foreignRow, overview.payload, s, 'строка чужого объекта');
  bad('getApartmentInvitation', card.result, { ...card.payload, rowId: 'a9' }, s, 'чужая квартира');
  bad('getApartmentInvitation', card.result, { objectId: OBJECT }, s, 'без rowId');
  bad('getInvitationOverview', overview.result, {}, s, 'без objectId');
  const dup = clone(overview.result);
  dup.rows.push(clone(dup.rows[0]));
  bad('getInvitationOverview', dup, overview.payload, s, 'повтор строки');
  for (const role of ['engineer', 'rp', 'admin', 'tech']) {
    const internal = { actorId: role, role };
    bad(
      'getInvitationOverview',
      { ...overview.result, ...internal },
      overview.payload,
      internal,
      role,
    );
    bad('getApartmentInvitation', { ...card.result, ...internal }, card.payload, internal, role);
  }
});

test('скрытые данные: ссылка в списке, токены, контакты, лишние поля — отказ', async () => {
  const { read } = await seeded();
  const s = session('manager');
  const overview = await read('manager', 'getInvitationOverview');
  const card = await read('manager', 'getApartmentInvitation', { rowId: 'a6' });
  const issued = overview.result.rows.find((row) => row.rowId === 'a6');
  assert.ok(issued.invitation);
  const mutateRow = (fn) => {
    const next = clone(overview.result);
    fn(
      next.rows.find((row) => row.rowId === 'a6'),
      next,
    );
    return next;
  };
  bad(
    'getInvitationOverview',
    mutateRow((row) => (row.share = card.result.share)),
    overview.payload,
    s,
    'share в списке',
  );
  for (const key of ['navToken', 'id', 'author', 'receipt', 'revokeReason', 'replacedAt']) {
    bad(
      'getInvitationOverview',
      mutateRow((row) => (row.invitation[key] = 'sentinel')),
      overview.payload,
      s,
      `invitation.${key}`,
    );
  }
  for (const key of ['phone', 'email', 'hours', 'contact']) {
    bad(
      'getInvitationOverview',
      mutateRow((row, next) => (next.managers[0][key] = 'sentinel')),
      overview.payload,
      s,
      `managers.${key}`,
    );
    bad(
      'getInvitationOverview',
      mutateRow((row) => (row.responsible[key] = 'sentinel')),
      overview.payload,
      s,
      `responsible.${key}`,
    );
  }
  for (const key of ['residentAccount', 'platformHomeId', 'receiptToken', 'responsibleLog']) {
    bad(
      'getInvitationOverview',
      mutateRow((row) => (row[key] = 'sentinel')),
      overview.payload,
      s,
      key,
    );
    bad('getApartmentInvitation', { ...card.result, [key]: 'x' }, card.payload, s, key);
  }
  bad(
    'getInvitationOverview',
    { ...overview.result, audit: [] },
    overview.payload,
    s,
    'лишнее поле ответа',
  );
  bad(
    'getApartmentInvitation',
    { ...card.result, share: { ...card.result.share, token: 'x' } },
    card.payload,
    s,
    'лишнее поле share',
  );
});

test('семантика ролей: ссылка, взять, назначить, сформировать, отозвать, isMe', async () => {
  const { read } = await seeded();
  const owner = await read('manager', 'getApartmentInvitation', { rowId: 'a6' });
  const share = owner.result.share;
  for (const actorId of ['admin', 'manager2']) {
    const s = session(actorId);
    const card = await read(actorId, 'getApartmentInvitation', { rowId: 'a6' });
    bad('getApartmentInvitation', { ...card.result, share }, card.payload, s, `share ${actorId}`);
    bad('getApartmentInvitation', { ...card.result, canIssue: true }, card.payload, s, 'canIssue');
    bad('getApartmentInvitation', { ...card.result, canRevoke: true }, card.payload, s, 'revoke');
    bad('getApartmentInvitation', { ...card.result, usable: true }, card.payload, s, 'usable');
  }
  const dev = await read('admin', 'getApartmentInvitation', { rowId: 'a6' });
  const ds = session('admin');
  bad('getApartmentInvitation', { ...dev.result, canTake: true }, dev.payload, ds, 'admin canTake');
  const mgr = session('manager');
  bad('getApartmentInvitation', { ...owner.result, canAssign: true }, owner.payload, mgr, 'assign');
  bad(
    'getApartmentInvitation',
    { ...owner.result, canTake: true },
    owner.payload,
    mgr,
    'take taken',
  );
  bad(
    'getApartmentInvitation',
    { ...owner.result, responsible: { ...owner.result.responsible, isMe: false } },
    owner.payload,
    mgr,
    'isMe',
  );
  bad(
    'getApartmentInvitation',
    { ...owner.result, share: undefined, invitation: null, status: { ...owner.result.status } },
    owner.payload,
    mgr,
    'share undefined key / invitation без статуса',
  );
  // У Администратора в списке «Назначить» доступно у каждой квартиры до жителя.
  const list = await read('admin', 'getInvitationOverview');
  const free = clone(list.result);
  free.rows.find((row) => row.status.key !== 'accepted').canAssign = false;
  bad('getInvitationOverview', free, list.payload, ds, 'admin canAssign до жителя');
  const mine = clone(list.result);
  mine.myContactsMissing = true;
  bad('getInvitationOverview', mine, list.payload, ds, 'myContactsMissing у admin');
});

test('состояние: статус, передача, блокер — только значения v8.12', async () => {
  const { read } = await seeded();
  const s = session('manager2');
  const card = await read('manager2', 'getApartmentInvitation', { rowId: 'a6' });
  assert.equal(card.result.blocker.reason, 'NOT_RESPONSIBLE');
  for (const patch of [
    { status: { ...card.result.status, label: 'Активно' } },
    { status: { ...card.result.status, color: 'green' } },
    { status: { key: 'paused', label: 'x', color: 'gray', filterKey: 'paused' } },
    { handoff: 'work' },
    { handoff: 'archive' },
    { blocker: 'Строка вместо объекта' },
    { blocker: { reason: 'NOT_RESPONSIBLE', message: 'Приглашениями управляет кто-то' } },
    { blocker: { reason: 'UNKNOWN', message: 'x' } },
    { blocker: { ...card.result.blocker, detail: 'x' } },
    { blocker: null },
    { invitation: { ...card.result.invitation, lifetime: 'decade' } },
    { invitation: { ...card.result.invitation, createdAt: 'вчера' } },
    { number: 302 },
    { serviceOpen: 'no' },
  ])
    bad(
      'getApartmentInvitation',
      { ...card.result, ...patch },
      card.payload,
      s,
      JSON.stringify(patch),
    );
});

test('после UC-20: «Принято жителем», архив, без команд; ссылка остаётся только владельцу', async () => {
  const { read } = await received();
  const accepted = async (actorId, name, extra) => {
    const out = await read(actorId, name, extra);
    return out;
  };
  for (const actorId of ['manager', 'manager2', 'admin']) {
    const s = session(actorId);
    const list = await accepted(actorId, 'getInvitationOverview');
    ok('getInvitationOverview', list, s);
    const row = list.result.rows.find((item) => item.rowId === 'a6');
    assert.equal(row.status.key, 'accepted');
    assert.ok(row.invitation, 'исторические поля приглашения сохранены');
    assert.equal(row.handoff, 'archive');
    for (const key of ['canTake', 'canAssign', 'canIssue', 'canRevoke', 'usable'])
      assert.equal(row[key], false, `${actorId} ${key}`);
    const card = await accepted(actorId, 'getApartmentInvitation', { rowId: row.rowId });
    ok('getApartmentInvitation', card, s);
    for (const key of ['canTake', 'canAssign', 'canIssue', 'canRevoke'])
      bad('getApartmentInvitation', { ...card.result, [key]: true }, card.payload, s, key);
    // v8.12 openResidentInvite: ссылка видна владельцу и после получения дома (NP-40).
    assert.equal(Boolean(card.result.share), actorId === 'manager', `share ${actorId}`);
    if (actorId !== 'manager')
      bad(
        'getApartmentInvitation',
        { ...card.result, share: { url: '#/resident/x', address: '', timeZone: 'Europe/Moscow' } },
        card.payload,
        s,
        'share не владельцу после UC-20',
      );
    bad(
      'getApartmentInvitation',
      { ...card.result, handoff: 'inviteWaiting' },
      card.payload,
      s,
      'принято → только archive',
    );
  }
});

function fakeFetch(body) {
  return async (url) => ({
    ok: true,
    status: 200,
    json: async () =>
      url.endsWith('/session')
        ? { actorId: 'manager', role: 'manager', displayName: 'М', csrfToken: 'c' }
        : body,
  });
}

test('HTTP: ответ вне контракта → CONTRACT, валидный проходит без изменений', async () => {
  const { read } = await seeded();
  const overview = await read('manager', 'getInvitationOverview');
  const card = await read('manager', 'getApartmentInvitation', { rowId: 'a6' });
  const http = (body) => createHttpApplicationApi({ baseUrl: '/api', fetchImpl: fakeFetch(body) });
  assert.deepEqual(
    await http(overview.result).getInvitationOverview({ objectId: OBJECT }),
    overview.result,
  );
  assert.deepEqual(
    await http(card.result).getApartmentInvitation({ objectId: OBJECT, rowId: 'a6' }),
    card.result,
  );
  const leaked = clone(overview.result);
  leaked.rows.find((row) => row.rowId === 'a6').share = card.result.share;
  for (const [name, body, payload] of [
    ['getInvitationOverview', leaked, { objectId: OBJECT }],
    ['getInvitationOverview', { revision: 7, rows: [] }, { objectId: OBJECT }],
    ['getInvitationOverview', overview.result, { objectId: 'o2' }],
    ['getApartmentInvitation', card.result, { objectId: OBJECT, rowId: 'a9' }],
    [
      'getApartmentInvitation',
      { ...card.result, role: 'admin' },
      { objectId: OBJECT, rowId: 'a6' },
    ],
  ])
    await assert.rejects(http(body)[name](payload), (e) => e.code === 'CONTRACT', name);
});

test('ссылка жителя: только hash-маршрут навигационной страницы с валидным токеном', async () => {
  const { read } = await seeded();
  const s = session('manager');
  const card = await read('manager', 'getApartmentInvitation', { rowId: 'a6' });
  const token = card.result.share.url.split('/').pop();
  assert.equal(card.result.share.url, `#/resident/${token}`);
  const withUrl = (url) => ({ ...card.result, share: { ...card.result.share, url } });
  const long = 'A'.repeat(32);
  // Канонический (Pages и HTTP) и форма ссылок v8.12.
  for (const url of [`#/resident/${token}`, `#resident/${token}`, `#/resident/${long}_-9`])
    ok('getApartmentInvitation', { result: withUrl(url), payload: card.payload }, s);
  for (const url of [
    `#/receive/${token}`,
    `#/resident/${token}/extra`,
    `#/resident/${token}?next=x`,
    `#/resident/`,
    `#/resident/short`,
    `#/resident/${'a'.repeat(129)}`,
    `#/resident/${token.slice(0, 10)}%2F${token.slice(10)}`,
    `#/resident/${token} `,
    `#//resident/${token}`,
    `#/Resident/${token}`,
    `/resident/${token}`,
    `resident/${token}`,
    `https://other.invalid/#/resident/${token}`,
    `https://example.github.io/app/#/resident/${token}`,
    `javascript:alert(1)//#/resident/${token}`,
    `data:text/html,#/resident/${token}`,
    `//other.invalid/#/resident/${token}`,
    '',
    null,
    42,
  ])
    bad('getApartmentInvitation', withUrl(url), card.payload, s, String(url));
});
