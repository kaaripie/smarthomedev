import assert from 'node:assert/strict';
import test from 'node:test';
import { isNavigationToken, parseResidentRoute, residentHash } from './route.mjs';
import {
  ResidentApiError,
  projectResidentPage,
  projectResidentReceipt,
  safeReceiptUrl,
} from './contract.mjs';
import {
  RESIDENT_CONFIRM_PATH,
  RESIDENT_PAGE_PATH,
  RESIDENT_REJECT_PATH,
  createHttpResidentApi,
} from './http-resident-api.mjs';
import {
  apartmentMeta,
  countdownText,
  receiptFailureScreen,
  receiptScreen,
  refreshDelay,
  residentScreen,
  wrongApartmentScreen,
  technicalScreen,
  telHref,
} from './view.mjs';

const TOKEN = 'a'.repeat(36);
const NOW = Date.parse('2026-12-08T12:00:00Z');
const APARTMENT = {
  number: '032',
  address: 'Демогород, Тестовая ул., 1',
  floor: 3,
  section: 1,
};

test('маршрут принимает обе формы и только длинный токен', () => {
  assert.deepEqual(parseResidentRoute(`#resident/${TOKEN}`), { kind: 'resident', token: TOKEN });
  assert.deepEqual(parseResidentRoute(`#/resident/${TOKEN}`), { kind: 'resident', token: TOKEN });
  assert.equal(residentHash(TOKEN), `#/resident/${TOKEN}`);
  // Короткий код приглашения (6 символов) — не идентификатор доступа.
  for (const hash of [
    '#resident/ABC234',
    '#/resident/',
    `#/resident/${TOKEN}/x`,
    '#/resident/%E0%A4%A',
  ]) {
    assert.deepEqual(parseResidentRoute(hash), { kind: 'resident', token: null }, hash);
  }
  assert.deepEqual(parseResidentRoute(`#receive/${TOKEN}`), { kind: 'receive', token: TOKEN });
  assert.deepEqual(parseResidentRoute(`#/receive/${TOKEN}`), { kind: 'receive', token: TOKEN });
  assert.deepEqual(parseResidentRoute('#/receive/ABC234'), { kind: 'receive', token: null });
  for (const hash of ['', '#', '#/registry', `#/receipts/${TOKEN}`, `#/residents/${TOKEN}`, null]) {
    assert.equal(parseResidentRoute(hash), null, String(hash));
  }
  assert.equal(isNavigationToken('x'.repeat(129)), false);
  assert.equal(isNavigationToken(`${'a'.repeat(35)}<`), false);
  assert.throws(() => residentHash('ABC234'));
});

test('контракт пропускает только поля для жителя', () => {
  const page = projectResidentPage({
    state: 'NP-30',
    apartment: { ...APARTMENT, id: 'a032', residentAccount: 'resident-demo', extra: 'Кладовая 5' },
    invitationValidUntil: '2027-01-08T12:00:00Z',
    manager: {
      id: 'manager',
      name: 'Тест',
      phone: '+7 000 000-00-00',
      email: 'manager@demo.example',
      hours: 'Будни (демо)',
      roles: ['manager'],
    },
    code: 'ABC234',
    navToken: TOKEN,
    residentAccount: 'resident-demo',
    receivedAt: '2026-12-01T00:00:00Z',
    services: [{ reason: 'Замена датчика' }],
    author: 'manager',
    timeZone: 'Europe/Moscow',
  });
  assert.deepEqual(page, {
    state: 'NP-30',
    apartment: {
      number: '032',
      address: APARTMENT.address,
      floor: '3',
      section: '1',
      extra: 'Кладовая 5',
    },
    manager: {
      name: 'Тест',
      phone: '+7 000 000-00-00',
      email: 'manager@demo.example',
      hours: 'Будни (демо)',
    },
    timeZone: 'Europe/Moscow',
    invitationValidUntil: '2027-01-08T12:00:00.000Z',
  });
});

test('NP-01 не содержит данных квартиры, даже если сервер их прислал', () => {
  assert.deepEqual(
    projectResidentPage({
      state: 'NP-01',
      apartment: APARTMENT,
      manager: { name: 'x', phone: '+70000000000' },
    }),
    { state: 'NP-01' },
  );
});

test('контракт отклоняет неизвестные состояния и неполные ответы', () => {
  for (const body of [
    null,
    [],
    { state: 'NP-99' },
    { state: 'NP-35' },
    { state: 'NP-30' },
    { state: 'NP-30', apartment: { address: 'x' } },
    { state: 'NP-10', apartment: APARTMENT },
    { state: 'NP-10', apartment: APARTMENT, invitationValidUntil: 'never' },
    { state: 'NP-31', apartment: APARTMENT, invitationValidUntil: null },
    {
      state: 'NP-31',
      apartment: APARTMENT,
      receipt: { url: 'javascript:alert(1)', validUntil: '2026-12-08T12:10:00Z' },
    },
  ]) {
    assert.throws(
      () => projectResidentPage(body),
      (e) => e instanceof ResidentApiError && e.code === 'CONTRACT',
    );
  }
});

test('контакты без телефона и e-mail, с некорректными значениями — не показываются', () => {
  const base = { state: 'NP-11', apartment: APARTMENT };
  assert.equal(projectResidentPage({ ...base, manager: { name: 'Тест' } }).manager, null);
  assert.equal(
    projectResidentPage({ ...base, manager: { name: 'Тест', phone: '12', email: 'not-mail' } })
      .manager,
    null,
  );
  assert.equal(
    projectResidentPage({ ...base, manager: { name: 'x'.repeat(81), phone: '+70000000000' } })
      .manager,
    null,
  );
  assert.equal(projectResidentPage({ ...base, timeZone: 'Mars/Base' }).timeZone, 'Europe/Moscow');
});

test('ссылка получения: только https или демо-маршрут receive', () => {
  assert.equal(safeReceiptUrl(`#/receive/${TOKEN}`), `#/receive/${TOKEN}`);
  assert.equal(
    safeReceiptUrl('https://salute.example/receive?x=1'),
    'https://salute.example/receive?x=1',
  );
  for (const url of [
    'http://salute.example',
    'javascript:alert(1)',
    'data:text/html,x',
    '#/receive/short',
    'https://u:p@x.example',
    1,
  ]) {
    assert.equal(safeReceiptUrl(url), null, String(url));
  }
});

function fakeFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { calls, fetchImpl };
}
const json = (status, body, headers = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: { get: (name) => headers[name] ?? null },
  json: async () => body,
});

test('HTTP: токен в теле POST, без cookie и Referer', async () => {
  const { calls, fetchImpl } = fakeFetch(() => json(200, { state: 'NP-11', apartment: APARTMENT }));
  const api = createHttpResidentApi({ baseUrl: '/api/cabinet/v1/', fetchImpl });
  const page = await api.getResidentPage(TOKEN);
  assert.equal(page.state, 'NP-11');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `/api/cabinet/v1${RESIDENT_PAGE_PATH}`);
  assert.ok(!calls[0].url.includes(TOKEN));
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.credentials, 'omit');
  assert.equal(calls[0].init.referrerPolicy, 'no-referrer');
  assert.equal(calls[0].init.cache, 'no-store');
  assert.equal(calls[0].init.redirect, 'error');
  assert.deepEqual(JSON.parse(calls[0].init.body), { token: TOKEN });
  assert.equal(calls[0].init.headers['X-CSRF-Token'], undefined);
});

test('HTTP: недопустимый токен не уходит на сервер', async () => {
  const { calls, fetchImpl } = fakeFetch(() => json(200, {}));
  const api = createHttpResidentApi({ fetchImpl });
  for (const token of [null, '', 'ABC234', '../registry']) {
    assert.deepEqual(await api.getResidentPage(token), { state: 'NP-01' });
  }
  assert.equal(calls.length, 0);
});

test('HTTP: 404 — NP-01, 429 — ограничение, сбои и мусор — недоступность', async () => {
  const cases = [
    [() => json(404, {}), { state: 'NP-01' }],
    [() => json(429, { error: { details: { retryAfter: 120 } } }), ['RATE_LIMITED', 120]],
    [() => json(429, null, { 'Retry-After': '30' }), ['RATE_LIMITED', 30]],
    [() => json(500, {}), ['UNAVAILABLE']],
    [() => json(403, {}), ['UNAVAILABLE']],
    [() => json(200, { state: 'NP-30' }), ['UNAVAILABLE']],
    [
      () => ({
        ...json(200, null),
        json: async () => {
          throw new SyntaxError('x');
        },
      }),
      ['UNAVAILABLE'],
    ],
    [
      () => {
        throw new TypeError('offline');
      },
      ['UNAVAILABLE'],
    ],
  ];
  for (const [handler, expected] of cases) {
    const api = createHttpResidentApi({ fetchImpl: fakeFetch(handler).fetchImpl });
    if (!Array.isArray(expected)) {
      assert.deepEqual(await api.getResidentPage(TOKEN), expected);
      continue;
    }
    await assert.rejects(api.getResidentPage(TOKEN), (e) => {
      assert.equal(e.code, expected[0]);
      if (expected[1]) assert.equal(e.retryAfter, expected[1]);
      return true;
    });
  }
});

test('HTTP: таймаут ответа даёт недоступность', async () => {
  const fetchImpl = (url, init) =>
    new Promise((resolve, reject) =>
      init.signal.addEventListener('abort', () => reject(new Error('abort'))),
    );
  const api = createHttpResidentApi({ fetchImpl, timeoutMs: 20 });
  await assert.rejects(api.getResidentPage(TOKEN), (e) => e.code === 'UNAVAILABLE');
});

test('HTTP: адрес API без query, секретов и чужих схем', () => {
  for (const baseUrl of [
    '',
    'ftp://x',
    '/api?x=1',
    'https://u:p@x/api',
    '//evil.example/api',
    '/api#x',
  ]) {
    assert.throws(
      () => createHttpResidentApi({ baseUrl, fetchImpl: () => {} }),
      (e) => e.code === 'CONFIG',
      baseUrl,
    );
  }
});

test('экраны: тексты прототипа и технические состояния документа', () => {
  const tz = 'Europe/Moscow';
  assert.equal(residentScreen({ state: 'NP-01' }).title, 'Ссылка не работает');
  assert.equal(residentScreen({ state: 'NP-01' }).apartment, null);
  assert.equal(residentScreen({ state: 'NP-01' }).contacts, null);
  const p = { apartment: { ...APARTMENT, extra: '' }, manager: null, timeZone: tz };
  const expired = residentScreen({
    ...p,
    state: 'NP-10',
    invitationValidUntil: '2026-12-01T09:30:00Z',
  });
  assert.equal(expired.title, 'Срок приглашения истёк');
  assert.match(
    expired.notice.text,
    /^Приглашение действовало до 01\.12\.2026, 12:30:00\. Получить дом/,
  );
  assert.equal(expired.contacts.head, 'Нужна помощь?');
  assert.equal(
    residentScreen({ ...p, state: 'NP-11' }).notice.text.startsWith(
      'Эта ссылка больше не действует.',
    ),
    true,
  );
  assert.equal(
    residentScreen({ ...p, state: 'NP-12' }).notice.text.startsWith(
      'Вы ответили, что это не ваша квартира. Эта ссылка',
    ),
    true,
  );
  const manager = {
    name: 'Тестовый менеджер (демо)',
    phone: '+7 000 000-00-00',
    email: '',
    hours: '',
  };
  assert.equal(
    residentScreen({ ...p, manager, state: 'NP-20' }).contacts.head,
    'Ответственный менеджер',
  );
  const active = residentScreen({ ...p, manager, state: 'NP-30', invitationValidUntil: null });
  assert.equal(active.contacts.head, 'Что-то не получается?');
  assert.equal(active.expiry, 'Срок действия не ограничен');
  assert.deepEqual(
    active.actions.map((a) => a.label),
    ['Да, это моя квартира', 'Нет, это не моя квартира'],
  );
  assert.equal(active.apartment.meta, 'Этаж 3, секция 1');
  assert.equal(residentScreen({ ...p, state: 'NP-40' }).notice.text, '✓ Дом уже получен');
  assert.equal(technicalScreen('NP-50').busy, true);
  assert.equal(technicalScreen('NP-50').title, 'Проверяем ссылку…');
  assert.equal(technicalScreen('NP-51').title, 'Не удаётся загрузить страницу');
  assert.equal(technicalScreen('NP-51').actions[0].label, 'Обновить страницу');
  assert.equal(technicalScreen('NP-52').title, 'Слишком много попыток');
  for (const kind of ['NP-50', 'NP-51', 'NP-52']) {
    assert.equal(technicalScreen(kind).apartment, null);
    assert.equal(technicalScreen(kind).contacts, null);
  }
});

test('экраны: вспомогательные форматы', () => {
  assert.equal(
    apartmentMeta({ floor: '', section: null, extra: 'вход со двора' }),
    'Вход со двора',
  );
  assert.equal(apartmentMeta({ floor: 2, section: '', extra: 'пентхаус' }), 'Этаж 2 · пентхаус');
  assert.equal(telHref('+7 (000) 000-00-00'), 'tel:+70000000000');
  assert.equal(countdownText(new Date(NOW + 125000).toISOString(), NOW), '2:05 осталось');
  assert.equal(countdownText(new Date(NOW - 1).toISOString(), NOW), '0:00 осталось');
  assert.equal(refreshDelay({ state: 'NP-20', pollAfter: 60 }, NOW), 60250);
  assert.equal(refreshDelay({ state: 'NP-11' }, NOW), null);
  assert.equal(
    refreshDelay({ state: 'NP-30', invitationValidUntil: new Date(NOW + 5000).toISOString() }, NOW),
    5250,
  );
  assert.equal(
    refreshDelay(
      { state: 'NP-30', invitationValidUntil: new Date(NOW + 400 * 86400000).toISOString() },
      NOW,
    ),
    86400000,
  );
});

test('HTTP: подтверждение и отказ — тот же безопасный POST, NP-35 только с кодом поддержки', async () => {
  const replies = [
    json(200, {
      state: 'NP-31',
      apartment: APARTMENT,
      invitationValidUntil: null,
      receipt: { url: 'https://salute.example/r/1', validUntil: '2026-12-08T12:10:00Z' },
    }),
    json(200, { state: 'NP-12', apartment: APARTMENT }),
    json(409, { error: { code: 'RECEIPT_UNAVAILABLE', details: { supportCode: 'UD-7F3A' } } }),
    json(409, { error: { code: 'RECEIPT_UNAVAILABLE', details: { supportCode: `UD-${TOKEN}` } } }),
    json(409, { error: { code: 'OTHER' } }),
  ];
  const { calls, fetchImpl } = fakeFetch(() => replies.shift());
  const api = createHttpResidentApi({ fetchImpl });
  assert.equal((await api.confirmResidentApartment(TOKEN)).state, 'NP-31');
  assert.equal((await api.rejectResidentApartment(TOKEN)).state, 'NP-12');
  await assert.rejects(
    api.confirmResidentApartment(TOKEN),
    (e) => e.code === 'RECEIPT_UNAVAILABLE' && e.supportCode === 'UD-7F3A',
  );
  // Код с токеном внутри — не безопасный, не показывается.
  await assert.rejects(
    api.confirmResidentApartment(TOKEN),
    (e) => e.code === 'RECEIPT_UNAVAILABLE' && e.supportCode === null,
  );
  await assert.rejects(api.confirmResidentApartment(TOKEN), (e) => e.code === 'UNAVAILABLE');
  assert.deepEqual(
    calls.map((c) => c.url),
    [
      RESIDENT_CONFIRM_PATH,
      RESIDENT_REJECT_PATH,
      RESIDENT_CONFIRM_PATH,
      RESIDENT_CONFIRM_PATH,
      RESIDENT_CONFIRM_PATH,
    ].map((path) => `/api/cabinet/v1${path}`),
  );
  for (const call of calls) {
    assert.equal(call.init.credentials, 'omit');
    assert.deepEqual(JSON.parse(call.init.body), { token: TOKEN });
  }
  assert.deepEqual(await api.rejectResidentApartment('ABC234'), { state: 'NP-01' });
  assert.equal(calls.length, 5);
});

test('контракт PWA-эмуляции: белый список и безопасная ссылка возврата', () => {
  const r = projectResidentReceipt({
    state: 'ready',
    apartment: { ...APARTMENT, residentAccount: 'x' },
    manager: null,
    authenticated: true,
    validUntil: '2026-12-08T12:10:00Z',
    invitationUrl: `#/resident/${TOKEN}`,
    receiptToken: TOKEN,
  });
  assert.deepEqual(Object.keys(r).sort(), [
    'apartment',
    'authenticated',
    'invitationUrl',
    'manager',
    'state',
    'timeZone',
    'validUntil',
  ]);
  assert.equal(
    projectResidentReceipt({
      state: 'NP-20',
      apartment: APARTMENT,
      invitationUrl: 'javascript:alert(1)',
    }).invitationUrl,
    null,
  );
  assert.deepEqual(projectResidentReceipt({ state: 'NP-01', apartment: APARTMENT }), {
    state: 'NP-01',
  });
  assert.throws(() => projectResidentReceipt({ state: 'NP-31', apartment: APARTMENT }));
  assert.throws(() => projectResidentReceipt({ state: 'ready', apartment: APARTMENT }));
});

test('экраны: NP-33, NP-35 и PWA-эмуляция — тексты прототипа и документа', () => {
  const page = { state: 'NP-30', apartment: APARTMENT, manager: null, timeZone: 'Europe/Moscow' };
  const wrong = wrongApartmentScreen(page);
  assert.equal(wrong.title, 'Получение умного дома');
  assert.equal(wrong.heading, 'Это не ваша квартира?');
  assert.deepEqual(
    wrong.actions.map((a) => [a.label, a.view]),
    [
      ['Вернуться', 'primary'],
      ['Да, отозвать приглашение', 'danger'],
    ],
  );
  assert.equal(wrong.actions[0].autoFocus, true);
  assert.equal(wrong.contacts, null);
  const failed = receiptFailureScreen(page, 'UD-7F3A');
  assert.equal(failed.title, 'Не удалось получить ссылку');
  assert.match(failed.notice.text, /сообщите ответственному менеджеру код: UD-7F3A\.$/);
  assert.equal(failed.actions[0].label, 'Повторить');
  assert.doesNotMatch(receiptFailureScreen(page, null).notice.text, /код:/);
  const base = {
    apartment: APARTMENT,
    manager: null,
    timeZone: 'Europe/Moscow',
    invitationUrl: `#/resident/${TOKEN}`,
  };
  const login = receiptScreen({
    ...base,
    state: 'ready',
    authenticated: false,
    validUntil: '2026-12-08T12:10:00Z',
  });
  assert.equal(login.title, 'Получение дома в Салют');
  assert.equal(login.actions[0].label, 'Авторизоваться в PWA (эмуляция)');
  assert.equal(login.expiry, 'До 15:10:00');
  const auth = receiptScreen({
    ...base,
    state: 'ready',
    authenticated: true,
    validUntil: '2026-12-08T12:10:00Z',
  });
  assert.equal(auth.actions[0].label, 'Получить дом (эмуляция)');
  const expired = receiptScreen({ ...base, state: 'receipt-expired' });
  assert.equal(expired.title, 'Ссылка получения дома истекла');
  assert.equal(expired.backLink.label, 'Вернуться к приглашению');
  assert.equal(receiptScreen({ ...base, state: 'NP-20' }).backLink.url, `#/resident/${TOKEN}`);
  assert.equal(receiptScreen({ ...base, state: 'NP-11', invitationUrl: null }).backLink, null);
  assert.equal(receiptScreen({ ...base, state: 'NP-40' }).title, 'Дом уже получен');
});
