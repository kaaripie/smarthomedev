// UC-18 «Сервис» в опубликованном кабинете R4: страницы кабинета → application API ЛК
// (демо-эмулятор с доверенной сессией демо-логина). Без стенда и без обращений к УД.
import { unpackStoredKitState } from '../../frontend/src/api/kit-lifecycle.ts';
import { test, expect } from '@playwright/test';
import { pickSelect } from '../helpers/select.mjs';
import { initialRegistryState } from '../../frontend/src/demo/initial-state.ts';
import { serviceInviteBlocker } from '../../frontend/src/shipments_service/service-rules.ts';
import { settledDrawer } from '../helpers/drawer.mjs';

const KEY = 'smarthome-sdds-registry-v1';
const stored = (page) =>
  page
    .evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'), KEY)
    .then(unpackStoredKitState);
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function actor(page, label) {
  const role = page.locator('.role').getByRole('combobox');
  await role.click();
  await page.getByRole('tree').getByText(label, { exact: true }).click();
  await expect(role).toHaveValue(label);
}
async function openApartment(page, number) {
  await page.getByRole('tab', { name: /^Все \(/ }).click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(number);
  await button(page, 'Открыть').click();
  const dialog = await settledDrawer(page);
  await expect(
    dialog.getByRole('heading', { name: `Квартира ${number}`, exact: true }),
  ).toBeVisible();
  return dialog;
}
const closeApartment = (dialog) => button(dialog, 'Вернуться в реестр').click();
const toast = (page, text) =>
  expect(page.locator('.shipments-toast').filter({ hasText: text })).toBeVisible();
const modal = (page, name) => page.getByRole('dialog', { name, exact: true });

async function start(page, seed) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  if (seed) {
    await page.addInitScript(
      ({ key, value }) => {
        if (!sessionStorage.getItem('service-seeded')) {
          localStorage.setItem(key, JSON.stringify(value));
          sessionStorage.setItem('service-seeded', '1');
        }
      },
      { key: KEY, value: seed },
    );
  }
  await page.goto('/');
  return errors;
}

test('передать → решить → назначить → начать; закрытие fail closed до проверок мастера', async ({
  page,
}, info) => {
  const errors = await start(page);
  await actor(page, 'РП застройщика');
  let card = await openApartment(page, '302');
  const history = card.locator('.service-history');
  await expect(history.getByRole('tab')).toHaveText('История сервисных заявок · 1');
  await button(card, 'Передать в сервис').click();
  let form = modal(page, 'Передать в сервис · квартира 302');
  await expect(form).toContainText('Автор: Застройщик Демо · Застройщик');
  await form
    .getByRole('textbox', { name: 'Что нужно сделать (обязательно)', exact: true })
    .fill('Не работает выключатель в коридоре');
  await pickSelect(form, 'Место выполнения работ (обязательно)', 'Квартира');
  await button(form, 'Передать в сервис').click();
  await toast(page, 'Заявка передана на подтверждение');
  const banner = card.getByRole('status', { name: 'Сервис' });
  await expect(banner).toContainText('SRV-104');
  await expect(banner).toContainText('Создана');
  await expect(banner).toContainText('Ожидается решение: РП или администратор интегратора');
  await expect(button(banner, 'Подтвердить')).toHaveCount(0);
  await expect(button(banner, 'Отозвать заявку')).toBeVisible();
  await expect(button(card, 'Передать в сервис')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('service-created.png') });
  await closeApartment(card);
  // У застройщика вкладка «Сервис» и колонка «Обращение» (apartmentTabs/apartmentTable v8.12).
  await page.getByRole('tab', { name: /^Сервис \(/ }).click();
  const registry = page.getByRole('region', { name: 'Реестр квартир' });
  await expect(registry).toContainText('302');
  await expect(
    registry.getByRole('columnheader', { name: 'Обращение', exact: true }),
  ).toBeVisible();
  await expect(registry.getByRole('row').filter({ hasText: '302' })).toContainText(
    'SRV-104 · Создана',
  );

  await actor(page, 'РП интегратора');
  card = await openApartment(page, '302');
  await button(card.getByRole('status', { name: 'Сервис' }), 'Подтвердить').click();
  form = modal(page, 'Подтвердить заявку SRV-104');
  await form
    .getByRole('textbox', { name: 'Комментарий (необязательно)', exact: true })
    .fill('Наладчик согласует визит');
  await button(form, 'Подтвердить').click();
  await toast(page, 'Заявка подтверждена');
  await expect(card.getByRole('status', { name: 'Сервис' })).toContainText('Подтвердил: РП Демо');
  await button(card, 'Сменить наладчика').click();
  form = modal(page, 'Сменить наладчика');
  await expect(form).toContainText('Доступно: 1. Исключено: 0.');
  await pickSelect(form, 'Наладчик', 'Наладчик 1');
  await button(form, 'Применить (1)').click();
  await expect(form).toHaveCount(0);
  await expect(card.getByRole('status', { name: 'Сервис' })).toContainText('Наладчик: Наладчик 1');
  await closeApartment(card);

  await actor(page, 'Наладчик');
  card = await openApartment(page, '302');
  const before = await stored(page);
  // Р-114: «Начать работу по сервису» – основная кнопка (заливка --surface-accent).
  const startService = button(card, 'Начать работу по сервису');
  await expect(startService).not.toHaveClass(/cab-danger-button/);
  const [fill, accent] = await startService.evaluate((el) => {
    const probe = document.createElement('div');
    probe.style.background = 'var(--surface-accent)';
    document.body.append(probe);
    const value = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [getComputedStyle(el).backgroundColor, value];
  });
  expect(fill).toBe(accent);
  await startService.click();
  const active = card.getByRole('status', { name: 'Сервис' });
  await expect(active).toContainText('Исполняется');
  await expect(active).toContainText('работа начата');
  // Отдельная сервисная заявка не выдаётся за работу по изменению версии.
  await expect(card.getByText('Назначенные работы', { exact: true })).toHaveCount(0);
  await expect(card.getByText(/Статус работ:/)).toHaveCount(0);
  const finish = button(active, 'Завершить сервис');
  await expect(finish).toBeDisabled();
  await expect(
    active.locator('span[title]').filter({ has: button(page, 'Завершить сервис') }),
  ).toHaveAttribute('title', 'Сначала повторно подтвердите затронутые шаги наладки');
  const saved = await stored(page);
  expect(saved.rows.find((r) => r.id === 'a3')).toEqual(before.rows.find((r) => r.id === 'a3'));
  const row = saved.rows.find((item) => item.id === 'a6');
  expect([row.worker, row.sealed, row.started, row.workCase.status]).toEqual([
    'w1',
    false,
    true,
    'В работе',
  ]);
  expect(saved.services.find((item) => item.id === 'SRV-104').status).toBe('Работы начаты');
  expect(serviceInviteBlocker(row, saved)?.reason).toBe('SERVICE_OPEN');
  await page.screenshot({ path: info.outputPath('service-in-work.png') });
  expect(errors).toEqual([]);
});

test('застройщик: «Сервис» 1→2→1 при создании и отзыве заявки — сразу, без перезагрузки и смены роли', async ({
  page,
}) => {
  const errors = await start(page);

  await actor(page, 'РП застройщика');
  const before = await page.evaluate(() => performance.timeOrigin);
  // Вкладки застройщика (apartmentTabs v8.12): aria-label «<подпись> (<число>)». За открытой
  // карточкой реестр скрыт: там проверяем атрибут aria-label (accessible name
  // скрытого элемента пуст), после закрытия — обязательно toHaveAccessibleName.
  const tab = (label, options = {}) =>
    page.getByRole('tab', { name: new RegExp(`^${label} \\(\\d+\\)$`), ...options });
  const registry = page.getByRole('region', { name: 'Реестр квартир' });
  await expect(tab('Сервис')).toHaveAccessibleName('Сервис (1)');
  await expect(tab('Передача заблокирована')).toHaveAccessibleName('Передача заблокирована (1)');

  let card = await openApartment(page, '302');
  await button(card, 'Передать в сервис').click();
  const form = modal(page, 'Передать в сервис · квартира 302');
  await form
    .getByRole('textbox', { name: 'Что нужно сделать (обязательно)', exact: true })
    .fill('Не работает выключатель в коридоре');
  await pickSelect(form, 'Место выполнения работ (обязательно)', 'Квартира');
  await button(form, 'Передать в сервис').click();
  await toast(page, 'Заявка передана на подтверждение');
  // ACK команды → проекция приглашений того же объекта перечитана ещё до закрытия карточки.
  await expect(tab('Сервис', { includeHidden: true })).toHaveAttribute('aria-label', 'Сервис (2)');
  await closeApartment(card);
  await expect(tab('Сервис')).toHaveAccessibleName('Сервис (2)');
  await expect(tab('Передача заблокирована')).toHaveAccessibleName('Передача заблокирована (0)');
  await tab('Сервис').click();
  await expect(registry).toContainText('302');

  card = await openApartment(page, '302');
  const banner = card.getByRole('status', { name: 'Сервис' });
  await button(banner, 'Отозвать заявку').click();
  await button(modal(page, 'Отозвать заявку SRV-104'), 'Отозвать').click();
  await expect(banner).toHaveCount(0);
  await expect(tab('Сервис', { includeHidden: true })).toHaveAttribute('aria-label', 'Сервис (1)');
  await closeApartment(card);
  // 302 вернулась в допустимую несервисную вкладку: передача снова заблокирована (не принята).
  await expect(tab('Сервис')).toHaveAccessibleName('Сервис (1)');
  await expect(tab('Передача заблокирована')).toHaveAccessibleName('Передача заблокирована (1)');
  await tab('Сервис').click();
  await expect(registry).toContainText('Квартиры не найдены. Измените фильтры.');
  await tab('Передача заблокирована').click();
  await expect(registry).toContainText('302');
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(before);
  expect(errors).toEqual([]);
});

test('решение второй стороны: отклонение с обоснованием → история, сервис закрыт', async ({
  page,
}) => {
  const errors = await start(page);
  await actor(page, 'РП интегратора');
  let card = await openApartment(page, '302');
  await button(card, 'Передать в сервис').click();
  const form = modal(page, 'Передать в сервис · квартира 302');
  await button(form, 'Передать в сервис').click();
  await expect(
    page
      .getByRole('alert', { name: 'Уведомление' })
      .filter({ hasText: 'Укажите, что нужно сделать' }),
  ).toBeVisible();
  await form
    .getByRole('textbox', { name: 'Что нужно сделать (обязательно)', exact: true })
    .fill('Проверить хаб');
  await button(form, 'Передать в сервис').click();
  await expect(
    page
      .getByRole('alert', { name: 'Уведомление' })
      .filter({ hasText: 'Выберите место выполнения работ' }),
  ).toBeVisible();
  await pickSelect(form, 'Место выполнения работ (обязательно)', 'Стенд');
  await button(form, 'Передать в сервис').click();
  await expect(card.getByRole('status', { name: 'Сервис' })).toContainText(
    'Ожидается решение: РП застройщика',
  );
  await expect(button(card, 'Подтвердить')).toHaveCount(0);
  await closeApartment(card);
  await actor(page, 'РП застройщика');
  card = await openApartment(page, '302');
  await button(card.getByRole('status', { name: 'Сервис' }), 'Отклонить').click();
  const reject = modal(page, 'Отклонить заявку SRV-104');
  await button(reject, 'Отклонить').click();
  await expect(
    page
      .getByRole('alert', { name: 'Уведомление' })
      .filter({ hasText: 'Укажите обоснование отклонения' }),
  ).toBeVisible();
  await reject
    .getByRole('textbox', { name: 'Обоснование отклонения (обязательно)', exact: true })
    .fill('Работы не требуются');
  await button(reject, 'Отклонить').click();
  await toast(page, 'Заявка отклонена');
  await expect(card.getByRole('status', { name: 'Сервис' })).toHaveCount(0);
  const history = card.locator('.service-history');
  await expect(history.getByRole('tab')).toHaveText('История сервисных заявок · 2');
  await history.getByRole('tab').click();
  await expect(history).toContainText('SRV-104 · Отклонена');
  await expect(history).toContainText('Отклонил: Застройщик Демо');
  await expect(button(card, 'Передать в сервис')).toBeVisible();
  expect(errors).toEqual([]);
});

test('отзыв автором → история; приглашение жителя больше не блокируется сервисом', async ({
  page,
}) => {
  const errors = await start(page);
  await actor(page, 'РП интегратора');
  const card = await openApartment(page, '302');
  await button(card, 'Передать в сервис').click();
  const form = modal(page, 'Передать в сервис · квартира 302');
  await form
    .getByRole('textbox', { name: 'Что нужно сделать (обязательно)', exact: true })
    .fill('Проверить хаб');
  await pickSelect(form, 'Место выполнения работ (обязательно)', 'Стенд');
  await button(form, 'Передать в сервис').click();
  let saved = await stored(page);
  expect(
    serviceInviteBlocker(
      saved.rows.find((row) => row.id === 'a6'),
      saved,
    ),
  ).toEqual({
    reason: 'SERVICE_OPEN',
    message: 'Сначала закройте или отзовите сервисное обращение',
  });
  await button(card.getByRole('status', { name: 'Сервис' }), 'Отозвать заявку').click();
  await button(modal(page, 'Отозвать заявку SRV-104'), 'Отозвать').click();
  await expect(card.getByRole('status', { name: 'Сервис' })).toHaveCount(0);
  const history = card.locator('.service-history');
  await history.getByRole('tab').click();
  await expect(history).toContainText('SRV-104 · Отозвана');
  await expect(history).toContainText('SRV-101 · Завершена');
  saved = await stored(page);
  const row = saved.rows.find((item) => item.id === 'a6');
  expect([row.service, row.workCase]).toEqual([undefined, undefined]);
  expect(serviceInviteBlocker(row, saved)).toBeNull();
  await closeApartment(card);
  await page.getByRole('tab', { name: /^Сервис и доработки/ }).click();
  await expect(page.getByRole('region', { name: 'Реестр квартир' })).not.toContainText('302');
  expect(errors).toEqual([]);
});

test('наследие: сохранённый флаг сервиса без заявки – без выдуманных фактов и действий', async ({
  page,
}) => {
  const legacy = initialRegistryState();
  delete legacy.services;
  delete legacy.serviceSequence;
  for (const row of legacy.rows) delete row.workCase;
  legacy.rows.find((row) => row.id === 'a9').service = true;
  const errors = await start(page, legacy);
  await actor(page, 'РП интегратора');
  const card = await openApartment(page, '501');
  const banner = card.getByRole('status', { name: 'Сервис' });
  await expect(banner).toContainText('записи заявки нет: автор, решение и исполнитель неизвестны');
  await expect(banner.getByRole('button')).toHaveCount(0);
  await expect(button(card, 'Передать в сервис')).toHaveCount(0);
  await expect(card.locator('.service-history')).toHaveCount(0);
  const saved = await stored(page);
  expect(saved.services).toBeUndefined();
  expect(errors).toEqual([]);
});
