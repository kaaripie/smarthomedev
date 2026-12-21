// UC-18 / Р-131 через страницы HTTP-сборки кабинета: браузер → createHttpApplicationApi → HTTP
// контрактного стенда ЛК (stands/cabinet-http-stand.mjs). Без harness и без демо-логина:
// личность – только сессия по куке стенда. Интеграция реального УД здесь не заявляется.
import { test, expect } from '@playwright/test';
import { pickSelect } from '../helpers/select.mjs';

const API = '/api/cabinet/v1';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const modal = (page, name) => page.getByRole('dialog', { name, exact: true });
const standState = async (request) => (await request.get('/stand/state')).json();

async function login(page, actor) {
  await page.goto(`/stand/login?actor=${actor}`);
  await expect(button(page, 'Обновить данные')).toBeEnabled();
}
async function openApartment(page, number) {
  await page.getByRole('tab', { name: /^Все \(/ }).click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(number);
  await button(page, 'Открыть').click();
  const card = page.getByRole('region', { name: `Квартира ${number}`, exact: true }).filter({
    has: page.getByRole('heading', { name: `Квартира ${number}`, exact: true }),
  });
  await expect(card).toBeVisible();
  return card;
}

test.beforeEach(async ({ request }) => {
  expect((await request.post('/stand/reset')).ok()).toBe(true);
});

test('HTTP: «Вернуть в работу» К9 = сервис; занятый наладчик – отказ; застройщик без действий', async ({
  page,
}, info) => {
  const requests = [];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => requests.push(new URL(request.url())));

  // Застройщик сервис не начинает: ни «Вернуть в работу», ни «Передать в сервис».
  await login(page, 'admin');
  let card = await openApartment(page, '303');
  await expect(button(card, 'Вернуть в работу')).toHaveCount(0);
  await expect(button(card, 'Передать в сервис')).toHaveCount(0);

  await login(page, 'engineer');
  card = await openApartment(page, '303');
  const open = async (worker) => {
    await button(card, 'Вернуть в работу').click();
    const form = modal(page, 'Вернуть в работу · квартира 303');
    await form
      .getByRole('textbox', { name: 'Описание работ', exact: true })
      .fill('Не срабатывает датчик протечки');
    await pickSelect(form, 'Наладчик', worker);
    await button(form, 'Продолжить').click();
    const sure = modal(page, 'Вернуть квартиру 303 в работу?');
    await expect(sure).not.toContainText('упаковать');
    await button(sure, 'Вернуть в работу').click();
    return form;
  };
  // Р-19: у Наладчика 1 активна сборка 201 – отказ без записи.
  const before = await standState(page.request);
  const form = await open('Наладчик 1');
  await expect(
    page.getByRole('alert').filter({ hasText: 'Сначала завершите или приостановите квартиру 201' }),
  ).toBeVisible();
  expect((await standState(page.request)).revision).toBe(before.revision);
  await button(form, 'Отмена').click();
  await open('Наладчик 2');
  const active = card.getByRole('status', { name: 'Сервис', exact: true });
  await expect(active).toContainText('В работе');
  await expect(active).toContainText('Описание работ: Не срабатывает датчик протечки');
  await page.screenshot({ path: info.outputPath('http-service-started.png') });

  const saved = await standState(page.request);
  const service = saved.services.at(-1);
  expect([service.id, service.status, service.by]).toEqual([
    'SRV-104',
    'Работы начаты',
    'engineer',
  ]);
  expect(service).not.toHaveProperty('place');
  const row = saved.rows.find((item) => item.id === 'a12');
  expect([row.worker, row.workCase.kind, row.workCase.status]).toEqual([
    'w2',
    'service',
    'В работе',
  ]);
  expect(row.readySnapshot).toEqual(before.rows.find((item) => item.id === 'a12').readySnapshot);
  expect(saved.rows.find((item) => item.id === 'a3')).toEqual(
    before.rows.find((item) => item.id === 'a3'),
  );

  // Застройщик видит статус, но действий по сервису нет.
  await login(page, 'admin');
  card = await openApartment(page, '303');
  const devBanner = card.getByRole('status', { name: 'Сервис', exact: true });
  await expect(devBanner).toContainText('В работе');
  await expect(devBanner.getByRole('button')).toHaveCount(0);
  await expect(
    card.getByRole('button', { name: /Отозвать|Отклонить|Завершить сервис/ }),
  ).toHaveCount(0);

  // Данные страниц – только API ЛК этого origin (вне origin – лишь шрифты темы SDDS); демо-хранилища нет.
  const origin = new URL(page.url()).origin;
  expect(
    requests
      .filter((url) => url.origin !== origin)
      .filter(
        (url) =>
          !(url.host === 'cdn-app.sberdevices.ru' && url.pathname.startsWith('/shared-static/')),
      )
      .map(String),
  ).toEqual([]);
  expect(
    requests.filter((url) => url.origin === origin && url.pathname.startsWith(API)).length,
  ).toBeGreaterThan(10);
  const calls = (await (await page.request.get('/stand/log')).json()).map((item) => item.name);
  for (const name of ['getReturnToWork', 'returnToWork', 'getApartmentService'])
    expect(calls).toContain(name);
  for (const name of ['createServiceRequest', 'approveServiceRequest', 'startServiceWork'])
    expect(calls).not.toContain(name);
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((key) => key.startsWith('smarthome')),
    ),
  ).toEqual([]);
  expect(errors).toEqual([]);
});

test('HTTP: роль только из сессии, CSRF, удалённые команды заявок, чужой объект скрыт', async ({
  page,
}) => {
  await login(page, 'admin');
  const session = await (await page.request.get(`${API}/session`)).json();
  expect(session).toMatchObject({ actorId: 'admin', role: 'admin' });
  const post = (path, data, csrf = session.csrfToken) =>
    page.request.post(API + path, { data, headers: csrf ? { 'X-CSRF-Token': csrf } : {} });
  const state = await standState(page.request);
  const command = {
    objectId: 'o1',
    rowId: 'a12',
    reason: 'Проверить датчик',
    workerId: 'w2',
    stage: 'tests',
  };

  // Без CSRF – отказ без записи.
  expect((await post('/commands/return-to-work', command, null)).status()).toBe(403);
  // «Роль РП интегратора» в теле не даёт администратору (застройщик) вернуть К9 в работу (Р-131, Р-137).
  const forged = await post('/commands/return-to-work', { ...command, role: 'rp', actorId: 'rp' });
  expect([403, 409, 422]).toContain(forged.status());
  expect((await forged.json()).error.code).toMatch(/FORBIDDEN|CONFLICT|VALIDATION|BLOCKED/);
  expect((await standState(page.request)).revision).toBe(state.revision);
  // Команд заявок больше нет.
  for (const path of [
    '/commands/create-service-request',
    '/commands/approve-service-request',
    '/commands/start-service-work',
  ])
    expect((await post(path, { objectId: 'o1', apartmentId: 'a12' })).status()).toBe(404);
  expect((await standState(page.request)).revision).toBe(state.revision);
  // Чужой объект не раскрывается.
  const foreign = await post('/service-requests/apartment', {
    objectId: 'o-foreign',
    apartmentId: 'a12',
    objectIds: ['o-foreign'],
  });
  expect(foreign.status()).toBe(404);
  // Без сессии – 401.
  const anonymous = await page.request.post(`${API}/service-requests/apartment`, {
    data: { objectId: 'o1', apartmentId: 'a12' },
    headers: { Cookie: '' },
  });
  expect([401, 403]).toContain(anonymous.status());
});
