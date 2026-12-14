// UC-18 через страницы HTTP-сборки кабинета: браузер → createHttpApplicationApi → HTTP
// контрактного стенда ЛК (stands/cabinet-http-stand.mjs). Без harness и без демо-логина:
// личность – только сессия по куке стенда. Интеграция реального УД здесь не заявляется.
import { test, expect } from '@playwright/test';
import { pickSelect } from '../helpers/select.mjs';

const API = '/api/cabinet/v1';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const modal = (page, name) => page.getByRole('dialog', { name, exact: true });
const toast = (page, text) =>
  expect(page.locator('.shipments-toast').filter({ hasText: text })).toBeVisible();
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

test('HTTP: передать → отозвать → история → передать → решить → назначить → старт параллельно сборке', async ({
  page,
}, info) => {
  const requests = [];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => requests.push(new URL(request.url())));

  await login(page, 'dev');
  let card = await openApartment(page, '302');
  await expect(card.locator('.service-history').getByRole('tab')).toHaveText(
    'История сервисных заявок · 1',
  );
  await button(card, 'Передать в сервис').click();
  let form = modal(page, 'Передать в сервис · квартира 302');
  await expect(form).toContainText('Автор: Застройщик Демо · Застройщик');
  await form
    .getByRole('textbox', { name: 'Что нужно сделать (обязательно)', exact: true })
    .fill('Не работает выключатель в коридоре');
  await pickSelect(form, 'Место выполнения работ (обязательно)', 'Квартира');
  await button(form, 'Передать в сервис').click();
  await toast(page, 'Заявка передана на подтверждение');
  await expect(card.getByRole('status', { name: 'Сервис' })).toContainText('SRV-104');
  await page.screenshot({ path: info.outputPath('http-service-created.png') });
  // Автор отзывает до решения → история, сервис закрыт, можно передать заново.
  await button(card.getByRole('status', { name: 'Сервис' }), 'Отозвать заявку').click();
  await button(modal(page, 'Отозвать заявку SRV-104'), 'Отозвать').click();
  await expect(card.getByRole('status', { name: 'Сервис' })).toHaveCount(0);
  await expect(card.locator('.service-history').getByRole('tab')).toHaveText(
    'История сервисных заявок · 2',
  );
  await button(card, 'Передать в сервис').click();
  form = modal(page, 'Передать в сервис · квартира 302');
  await form
    .getByRole('textbox', { name: 'Что нужно сделать (обязательно)', exact: true })
    .fill('Повторно: выключатель в коридоре');
  await pickSelect(form, 'Место выполнения работ (обязательно)', 'Квартира');
  await button(form, 'Передать в сервис').click();
  await expect(card.getByRole('status', { name: 'Сервис' })).toContainText('SRV-105');

  await login(page, 'rp');
  card = await openApartment(page, '302');
  await button(card.getByRole('status', { name: 'Сервис' }), 'Подтвердить').click();
  form = modal(page, 'Подтвердить заявку SRV-105');
  await form
    .getByRole('textbox', { name: 'Комментарий (необязательно)', exact: true })
    .fill('Наладчик согласует визит');
  await button(form, 'Подтвердить').click();
  await toast(page, 'Заявка подтверждена');
  await button(card, 'Сменить наладчика').click();
  form = modal(page, 'Сменить наладчика');
  await pickSelect(form, 'Наладчик', 'Наладчик 1');
  await button(form, 'Применить (1)').click();
  await expect(card.getByRole('status', { name: 'Сервис' })).toContainText('Наладчик: Наладчик 1');

  // Начатый сервис не занимает лимит «одна активная квартира» (docs/scenarios.md, UC18):
  // у наладчика идёт сборка 201, сервис 302 начинается параллельно, 201 не меняется.
  await login(page, 'w1');
  card = await openApartment(page, '302');
  const before = await standState(page.request);
  await button(card, 'Начать работу по сервису').click();
  const active = card.getByRole('status', { name: 'Сервис' });
  await expect(active).toContainText('Исполняется');
  await expect(active).toContainText('работа начата');
  await expect(page.getByRole('alert', { name: 'Уведомление' })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('http-service-started.png') });

  const saved = await standState(page.request);
  const first = saved.services.find((item) => item.id === 'SRV-104');
  const second = saved.services.find((item) => item.id === 'SRV-105');
  expect([first.status, first.by]).toEqual(['Отозвана', 'dev']);
  // Эталон: назначение меняет исполнителя квартиры; исполнитель заявки фиксируется при старте.
  expect([second.status, second.by, second.decision.by, second.startedBy]).toEqual([
    'Работы начаты',
    'dev',
    'rp',
    'w1',
  ]);
  expect(saved.revision).toBeGreaterThan(before.revision);
  expect(saved.rows.find((row) => row.id === 'a6')).toMatchObject({ service: true, worker: 'w1' });
  expect(saved.rows.find((row) => row.id === 'a6').workCase.status).toBe('В работе');
  // Сборка 201 (a3) у того же наладчика не тронута.
  expect(saved.rows.find((row) => row.id === 'a3')).toEqual(
    before.rows.find((row) => row.id === 'a3'),
  );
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
  for (const name of [
    'createServiceRequest',
    'approveServiceRequest',
    'assign',
    'startServiceWork',
    'withdrawServiceRequest',
  ])
    expect(calls).toContain(name);
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((key) => key.startsWith('smarthome')),
    ),
  ).toEqual([]);
  expect(errors).toEqual([]);
});

test('HTTP: роль только из сессии, CSRF, чужой объект и неотгруженная квартира скрыты', async ({
  page,
}) => {
  await login(page, 'dev');
  const session = await (await page.request.get(`${API}/session`)).json();
  expect(session).toMatchObject({ actorId: 'dev', role: 'dev' });
  const post = (path, data, csrf = session.csrfToken) =>
    page.request.post(API + path, { data, headers: csrf ? { 'X-CSRF-Token': csrf } : {} });

  // Без CSRF – отказ без записи.
  const noCsrf = await post(
    '/commands/create-service-request',
    { objectId: 'o1', apartmentId: 'a6', problem: 'x', place: 'Квартира', idempotencyKey: 'k0' },
    null,
  );
  expect(noCsrf.status()).toBe(403);
  // Заявка застройщика; «роль администратора» в теле не даёт права решить свою же заявку.
  const created = await post('/commands/create-service-request', {
    objectId: 'o1',
    apartmentId: 'a6',
    problem: 'Проверить датчик',
    place: 'Квартира',
    idempotencyKey: 'k1',
    role: 'admin',
    actorId: 'admin',
  });
  expect(created.status()).toBe(200);
  const state = await standState(page.request);
  const srv = state.services.find((item) => item.apt === 'a6' && item.status !== 'Завершена');
  expect([srv.by, srv.origin]).toEqual(['dev', 'Застройщик']);
  const approve = await post('/commands/approve-service-request', {
    objectId: 'o1',
    requestId: srv.id,
    comment: 'сам себе',
    role: 'admin',
    actorId: 'admin',
  });
  expect([403, 409]).toContain(approve.status());
  expect((await approve.json()).error.code).toMatch(/FORBIDDEN|CONFLICT/);
  expect((await standState(page.request)).revision).toBe(state.revision);
  // Повтор той же команды идемпотентен – новая заявка не создаётся.
  const again = await post('/commands/create-service-request', {
    objectId: 'o1',
    apartmentId: 'a6',
    problem: 'Проверить датчик',
    place: 'Квартира',
    idempotencyKey: 'k1',
  });
  expect(again.status()).toBe(200);
  expect((await standState(page.request)).services.length).toBe(state.services.length);
  // Неотгруженная 201 застройщику не видна; чужой объект не раскрывается.
  const hidden = await post('/service-requests/apartment', { objectId: 'o1', apartmentId: 'a3' });
  expect([403, 404]).toContain(hidden.status());
  const foreign = await post('/service-requests/apartment', {
    objectId: 'o-foreign',
    apartmentId: 'a6',
    objectIds: ['o-foreign'],
  });
  expect(foreign.status()).toBe(404);
  // Без сессии – 401.
  const anonymous = await page.request.post(`${API}/service-requests/apartment`, {
    data: { objectId: 'o1', apartmentId: 'a6' },
    headers: { Cookie: '' },
  });
  expect([401, 403]).toContain(anonymous.status());
});
