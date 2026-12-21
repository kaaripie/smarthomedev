// UC-18 «Сервис» (Р-131, Р-132) в кабинете на демо-эмуляторе: сервис – тот же «Вернуть в
// работу», но для отгруженного комплекта (К9) и без повторной упаковки. Заявок, согласования,
// отклонения и отзыва нет. Сид: 303 – отгруженный К9 (Наладчик 2), 201 – активная сборка
// Наладчика 1, 501 – сервис на паузе (К13) у Наладчика 1.
import { unpackStoredKitState } from '../../frontend/src/api/kit-lifecycle.ts';
import { test, expect } from '@playwright/test';
import { confirmInstall } from '../helpers/install-check.mjs';
import { pickSelect } from '../helpers/select.mjs';
import { freshCabinetState, initialRegistryState } from '../../frontend/src/demo/initial-state.ts';
import { serviceInviteBlocker } from '../../frontend/src/shipments_service/service-rules.ts';
import { settledDrawer } from '../helpers/drawer.mjs';

const KEY = 'smarthome-sdds-registry-v1';
const NUMBER = '303';
const PROBLEM = 'Не срабатывает датчик протечки в ванной';
const shots = process.env.SERVICE_SHOTS_DIR;
const stored = (page) =>
  page
    .evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'), KEY)
    .then(unpackStoredKitState);
const rowOf = async (page, id = 'a12') => (await stored(page)).rows.find((r) => r.id === id);
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const modal = (page, name) => page.getByRole('dialog', { name, exact: true });
const banner = (card) => card.getByRole('status', { name: 'Сервис', exact: true });
const notice = (card, label) =>
  card.getByRole('status', { name: 'Уведомление: ' + label, exact: true });
const alert = (page, text) =>
  page.getByRole('alert', { name: 'Уведомление' }).filter({ hasText: text });
async function dismissAlerts(page) {
  const alerts = page.getByRole('alert', { name: 'Уведомление' });
  for (let i = await alerts.count(); i > 0; i--) await alerts.first().getByRole('button').click();
  await expect(alerts).toHaveCount(0);
}
const stageTab = (dialog, name) =>
  dialog.getByRole('tablist', { name: 'Этапы наладки' }).getByRole('tab', { name, exact: true });
const shot = async (page, info, name) => {
  await page.screenshot({ path: info.outputPath(name) });
  if (shots) await page.screenshot({ path: `${shots}/${name}` });
};

async function actor(page, label) {
  const role = page.locator('.role').getByRole('combobox');
  if ((await role.inputValue()) !== label) {
    await role.click();
    await page.getByRole('tree').getByText(label, { exact: true }).click();
  }
  await expect(role).toHaveValue(label);
  await expect(button(page, 'Обновить данные')).toBeEnabled();
}
async function openApartment(page, label, number = NUMBER) {
  await actor(page, label);
  const all = page.getByRole('tab', { name: /^Все \(/ });
  if (await all.count()) await all.click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(number);
  await button(page, 'Открыть').click();
  const dialog = await settledDrawer(page);
  await expect(
    dialog.getByRole('heading', { name: `Квартира ${number}`, exact: true }),
  ).toBeVisible();
  return dialog;
}
const closeApartment = (dialog) => button(dialog, 'Вернуться в реестр').click();

async function start(page, seed) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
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
  await expect(button(page, 'Обновить данные')).toBeEnabled();
  return errors;
}

/** Открыть «Вернуть в работу» у К9 и дойти до подтверждения. */
async function returnForm(page, card, worker, stage) {
  await button(card, 'Вернуть в работу').click();
  const form = modal(page, `Вернуть в работу · квартира ${NUMBER}`);
  await expect(form).toContainText('пломба, фото, привязки и маркировка сохраняются');
  const next = button(form, 'Продолжить');
  await form.getByRole('textbox', { name: 'Описание работ', exact: true }).fill(PROBLEM);
  await pickSelect(form, 'Наладчик', worker);
  if (stage) await pickSelect(form, 'Вернуть на этап', stage);
  await next.click();
  return form;
}

// Итоговые проверки по порядку эталона (как service-full.spec).
async function passFinalChecks(dialog, physical) {
  const keys = await dialog
    .locator('[data-final]')
    .evaluateAll((items) => items.map((el) => el.getAttribute('data-final')));
  expect(keys[0]).toBe('final_count');
  for (const [i, key] of keys.entries()) {
    const row = dialog.locator(`[data-final="${key}"]`);
    const last = i === keys.length - 1;
    const check = async (name) => {
      const input = row.getByRole('checkbox', { name, exact: true });
      await expect(input).toBeEnabled();
      await row.locator('label').filter({ hasText: name }).first().click();
      if (!last) await expect(input).toBeChecked();
    };
    if (key === 'final_count') {
      const field = row.getByRole('spinbutton', { name: 'Физических на стенде' });
      await field.fill(String(physical));
      await field.blur();
      await row.getByRole('button', { name: 'Подтвердить', exact: true }).click();
    } else if (key.startsWith('final_online_')) {
      await row.getByRole('button', { name: 'Запустить', exact: true }).click();
      await expect(row).toContainText('Подтвердите результат на стенде');
      await check('Сценарий сработал');
    } else if (key === 'final_router_off') await check('Интернет отключён');
    // 18.12: перезапуск питания стенда после отключения интернета.
    else if (key === 'final_power_cycle')
      await check('Питание перезапущено, устройства включились');
    else if (key.startsWith('final_offline_')) await check('Сценарий сработал');
    else if (key === 'final_restore') {
      await row.getByRole('button', { name: 'Подтвердить', exact: true }).click();
      if (!last) await expect(row.getByRole('button', { name: '✓ Подтверждено' })).toBeVisible();
    } else if (key.startsWith('final_engineer_')) await check('Проверка выполнена');
    else throw new Error('Неизвестная строка итоговых проверок: ' + key);
  }
}

test('Р-131: инженер возвращает К9 в сервис без «Упаковки»; занятый наладчик – отказ; «Завершить сервис» – снова К9 с той же пломбой', async ({
  page,
}, info) => {
  test.setTimeout(180000);
  const errors = await start(page);
  // Чистый демо-старт ещё не записал хранилище: эталон К9 – исходный сид.
  const shipped =
    (await stored(page))?.rows.find((r) => r.id === 'a12') ??
    unpackStoredKitState(freshCabinetState()).rows.find((r) => r.id === 'a12');
  expect([shipped.kitStatus, shipped.sealed]).toEqual(['K9', true]);

  // Наладчик и застройщик не начинают сервис: кнопки нет.
  let card = await openApartment(page, 'Наладчик 2 · Наладчик');
  await expect(button(card, 'Вернуть в работу')).toHaveCount(0);
  await closeApartment(card);
  card = await openApartment(page, 'Администратор');
  await expect(button(card, 'Вернуть в работу')).toHaveCount(0);
  await expect(button(card, 'Передать в сервис')).toHaveCount(0);
  await closeApartment(card);

  card = await openApartment(page, 'Инженер');
  await button(card, 'Вернуть в работу').click();
  let form = modal(page, `Вернуть в работу · квартира ${NUMBER}`);
  // Этапы сервиса – без «Упаковки».
  await form.getByRole('combobox', { name: 'Вернуть на этап', exact: true }).click();
  const stages = page.getByRole('treeitem');
  await expect(stages).toHaveText(['Головные устройства', 'Устройства', 'Проверка комплекта']);
  await page.keyboard.press('Escape');
  await expect(form.getByRole('combobox', { name: 'Вернуть на этап' })).toHaveValue(
    'Проверка комплекта',
  );
  await expect(form.getByRole('textbox', { name: 'Причина возврата' })).toHaveCount(0);
  await button(form, 'Отмена').click();

  // Наладчик 1 ведёт активную сборку 201: общий лимит (Р-19) – отказ без записи.
  const before = (await stored(page))?.revision ?? null;
  form = await returnForm(page, card, 'Наладчик 1');
  let confirm = modal(page, `Вернуть квартиру ${NUMBER} в работу?`);
  await expect(confirm).toContainText('Вы уверены?');
  await expect(confirm).not.toContainText('упаковать');
  await expect(confirm).toContainText('Этап: Проверка комплекта. Наладчик: Наладчик 1.');
  await expect(confirm).toContainText('Описание работ: ' + PROBLEM);
  await shot(page, info, 'service-confirm.png');
  await button(confirm, 'Вернуть в работу').click();
  await expect(alert(page, 'Сначала завершите или приостановите квартиру 201')).toBeVisible();
  await expect(form).toBeVisible();
  await shot(page, info, 'service-blocked-worker.png');
  await dismissAlerts(page);
  expect((await stored(page))?.revision ?? null).toBe(before);

  // Свободный Наладчик 2 – сервис начат.
  await pickSelect(form, 'Наладчик', 'Наладчик 2');
  await button(form, 'Продолжить').click();
  confirm = modal(page, `Вернуть квартиру ${NUMBER} в работу?`);
  await button(confirm, 'Вернуть в работу').click();
  await expect(confirm).toHaveCount(0);
  await expect(banner(card)).toContainText('В работе');
  await expect(banner(card)).toContainText('Описание работ: ' + PROBLEM);
  await expect(banner(card)).toContainText('повторная упаковка не требуется');
  await expect(button(card, 'Вернуть в работу')).toHaveCount(0);
  const started = await rowOf(page);
  // В работе комплект не считается опечатанным (sealed=false), но пломба и фото хранятся.
  expect(started).toMatchObject({ kitStatus: 'K12', worker: 'w2', sealed: false, phase: 'tests' });
  expect(started.readySnapshot.seal).toEqual(shipped.readySnapshot.seal);
  const saved = await stored(page);
  const request = saved.services.at(-1);
  expect([request.id, request.status, request.problem]).toEqual([
    'SRV-104',
    'Работы начаты',
    PROBLEM,
  ]);
  expect(request).not.toHaveProperty('place');
  expect(serviceInviteBlocker(started, saved)?.message).toBe('Сначала завершите сервис');
  await shot(page, info, 'service-started-engineer.png');
  await closeApartment(card);

  // Застройщик видит статус, но не действия.
  card = await openApartment(page, 'Администратор');
  await expect(
    card.getByRole('button', { name: /Отозвать|Отклонить|заявк|Передать в сервис/ }),
  ).toHaveCount(0);
  await expect(button(card, 'Завершить сервис')).toHaveCount(0);
  await closeApartment(card);

  // Наладчик 2: уведомление «Сервис: …», этап «Проверка комплекта», проверки, завершение.
  card = await openApartment(page, 'Наладчик 2 · Наладчик');
  await expect(notice(card, 'Сервис')).toContainText('Сервис: ' + PROBLEM);
  await expect(stageTab(card, 'Проверка комплекта')).toHaveAttribute('aria-selected', 'true');
  const finish = button(banner(card), 'Завершить сервис');
  await expect(finish).toBeDisabled();
  await shot(page, info, 'service-technician-notice.png');
  await passFinalChecks(card, started.snapshot.positions.length);
  await expect(finish).toBeEnabled();
  await expect(notice(card, 'Сервис')).toHaveCount(0);
  // После проверки упаковка не повторяется: шаг «Упаковка» – «Не требуется».
  await expect(card.locator('#stage-status-packing')).toHaveText('Не требуется');
  await expect(card).toContainText('повторная упаковка не требуется, пломба и фото прежние');
  // Р-05: карточка полная – «Упаковка» показывает прежние пломбу и фото только для чтения.
  await stageTab(card, 'Упаковка').click();
  await expect(card.getByRole('region', { name: 'Пломба комплекта' })).toBeVisible();
  expect(
    await card
      .locator('#assembly-content')
      .getByRole('button')
      .evaluateAll((items) =>
        items
          .map((el) => el.textContent.trim())
          .filter((name) => !['Скачать документацию', 'Скачать PDF пломбы'].includes(name)),
      ),
  ).toEqual([]);
  await shot(page, info, 'service-checks-passed.png');
  await finish.click();
  const complete = modal(page, 'Завершить сервис SRV-104');
  await expect(complete).toContainText('Пломба и фото не меняются');
  await expect(complete.getByRole('checkbox')).toHaveCount(0);
  await expect(complete.getByRole('button', { name: /Отменить сервис/ })).toHaveCount(0);
  await button(complete, 'Завершить сервис').click();
  await expect(alert(page, 'Опишите выполненные работы')).toBeVisible();
  await dismissAlerts(page);
  await complete
    .getByRole('textbox', { name: 'Комментарий: что выполнено (обязательно)', exact: true })
    .fill('Датчик перенастроен, проверки пройдены');
  await shot(page, info, 'service-complete-form.png');
  await button(complete, 'Завершить сервис').click();
  await expect(complete).toHaveCount(0);
  await expect(banner(card)).toHaveCount(0);
  const history = card.locator('.service-history');
  await history.getByRole('tab').click();
  await expect(history).toContainText('SRV-104 · Завершена');
  await expect(history).toContainText('Выполнено: Датчик перенастроен, проверки пройдены');
  const done = await rowOf(page);
  expect([done.kitStatus, done.sealed, done.shipped]).toEqual(['K9', true, true]);
  // Та же пломба: снимок готовности (код пломбы, документ) не перезаписан, упаковки заново нет.
  expect(done.readySnapshot).toEqual(started.readySnapshot);
  expect(done.readySnapshot.seal).toEqual(shipped.readySnapshot.seal);
  expect(done.packing).toEqual(shipped.packing);
  await shot(page, info, 'service-completed-k9.png');
  expect(errors).toEqual([]);
});

// Р-72: на время сервиса приглашение приостановлено (NP-20), срок не продлевается; после
// «Завершить сервис» та же ссылка снова действует.
test('Р-72: сервис 303 приостанавливает приглашение без продления срока; после завершения ссылка та же', async ({
  page,
  context,
}, info) => {
  test.setTimeout(180000);
  const errors = await start(page);
  await actor(page, 'Менеджер застройщика');
  const all = page.getByRole('tab', { name: /^Все \(/ });
  if (await all.count()) await all.click();
  await button(page, `Взять себе квартиру ${NUMBER}`).click();
  // Р-139 (18.12): приглашение – только после «Монтаж подтверждён».
  await confirmInstall(page, NUMBER);
  if (await all.count()) await all.click();
  await button(page, `Пригласить в квартиру ${NUMBER}`).click();
  await button(page, 'Сформировать').click();
  const invite = page.getByRole('dialog').filter({ has: page.getByLabel('Навигационная ссылка') });
  const link = await invite.getByLabel('Навигационная ссылка').inputValue();
  const term = (await invite.textContent()).match(/Действует до [^А-Яа-я]+/)?.[0];
  expect(term).toBeTruthy();
  await button(page, 'Закрыть').click();
  const resident = await context.newPage();
  const state = (np) =>
    expect(resident.locator('.resident-card')).toHaveAttribute('data-state', np);
  await resident.goto('/' + link.slice(link.indexOf('#')));
  await state('NP-30');

  let card = await openApartment(page, 'Инженер');
  await returnForm(page, card, 'Наладчик 2');
  await button(modal(page, `Вернуть квартиру ${NUMBER} в работу?`), 'Вернуть в работу').click();
  await expect(banner(card)).toContainText('В работе');
  await closeApartment(card);
  await resident.reload();
  await state('NP-20');
  await expect(resident.getByText(/срок его действия не продлевается/).first()).toBeVisible();
  // Уведомление выезжает с анимацией – снимок после её окончания.
  await resident.waitForTimeout(800);
  await shot(resident, info, 'service-resident-paused.png');

  card = await openApartment(page, 'Наладчик 2 · Наладчик');
  await passFinalChecks(card, (await rowOf(page)).snapshot.positions.length);
  await button(banner(card), 'Завершить сервис').click();
  const complete = modal(page, 'Завершить сервис SRV-104');
  await complete
    .getByRole('textbox', { name: 'Комментарий: что выполнено (обязательно)', exact: true })
    .fill('Датчик перенастроен');
  await button(complete, 'Завершить сервис').click();
  await expect(complete).toHaveCount(0);
  await closeApartment(card);
  await resident.reload();
  await state('NP-30');

  await actor(page, 'Менеджер застройщика');
  if (await all.count()) await all.click();
  await button(page, `Приглашение квартиры ${NUMBER}`).click();
  const again = page.getByRole('dialog').filter({ has: page.getByLabel('Навигационная ссылка') });
  expect(await again.getByLabel('Навигационная ссылка').inputValue()).toBe(link);
  await expect(again).toContainText(term);
  expect(errors).toEqual([]);
});

test('Р-132: «Заменить устройство» головного недоступно, пока привязаны подчинённые; после отвязки – работает', async ({
  page,
}, info) => {
  test.setTimeout(120000);
  const errors = await start(page);
  let card = await openApartment(page, 'Инженер');
  await returnForm(page, card, 'Наладчик 2', 'Головные устройства');
  await button(modal(page, `Вернуть квартиру ${NUMBER} в работу?`), 'Вернуть в работу').click();
  await expect(banner(card)).toContainText('В работе');
  await closeApartment(card);

  card = await openApartment(page, 'Наладчик 2 · Наладчик');
  await stageTab(card, 'Головные устройства').click();
  const head = card.getByRole('region', { name: 'Головная позиция H1', exact: true });
  const blocked = head.locator('[data-replace-blocker="HEAD_HAS_DEPENDENTS"]');
  await expect(blocked).toHaveAttribute('aria-label', /сначала отвяжите подчинённые устройства/i);
  await expect(button(head, 'Заменить устройство')).toBeDisabled();
  await blocked.hover();
  await expect(page.getByText(/сначала отвяжите подчинённые устройства/i).first()).toBeVisible();
  await shot(page, info, 'r132-head-blocked.png');

  // Подчинённое H1 – S1: отвязать через «Заменить устройство».
  const bound = await rowOf(page);
  expect(bound.bound.S1).toBeTruthy();
  await stageTab(card, 'Устройства').click();
  await card
    .getByRole('complementary', { name: 'Комнаты и устройства' })
    .getByRole('button', { name: /^S1 · / })
    .first()
    .click();
  const s1 = card.getByRole('region', { name: 'Позиция S1', exact: true });
  await button(s1, 'Заменить устройство').click();
  await button(modal(page, 'Заменить устройство S1?'), 'Отключить устройство').click();
  await expect.poll(async () => (await rowOf(page)).bound.S1).toBeUndefined();

  await stageTab(card, 'Головные устройства').click();
  await expect(head.locator('[data-replace-blocker]')).toHaveCount(0);
  const replace = button(head, 'Заменить устройство');
  await expect(replace).toBeEnabled();
  await replace.click();
  const dialog = modal(page, 'Заменить устройство H1?');
  await expect(dialog).not.toContainText('подчинённ');
  await dialog
    .getByRole('button')
    .filter({ hasNotText: /^(Отмена|Закрыть)$/ })
    .last()
    .click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await rowOf(page)).bound.H1).toBeUndefined();
  const after = await rowOf(page);
  // Автопереноса нет: прочие подчинённые других головных не тронуты.
  expect(after.bound.Ws1).toBe(bound.bound.Ws1);
  await shot(page, info, 'r132-head-replaced.png');
  expect(errors).toEqual([]);
});

test('К13: сервис на паузе у наладчика – уведомление «Сервис: …» и общий лимит Р-19', async ({
  page,
}, info) => {
  const errors = await start(page);
  const card = await openApartment(page, 'Наладчик', '501');
  await expect(banner(card)).toContainText('Приостановлен');
  await expect(notice(card, 'Сервис')).toContainText('Сервис: ');
  // У Наладчика 1 активна 201: продолжить сервис нельзя, пока не приостановлена 201.
  await expect(button(banner(card), 'Продолжить работу')).toBeDisabled();
  await shot(page, info, 'service-k13-paused.png');
  expect(errors).toEqual([]);
});

test('наследие: сохранённый флаг сервиса без записи – без выдуманных фактов и действий', async ({
  page,
}) => {
  const legacy = initialRegistryState();
  delete legacy.services;
  delete legacy.serviceSequence;
  for (const row of legacy.rows) delete row.workCase;
  legacy.rows.find((row) => row.id === 'a9').service = true;
  const errors = await start(page, legacy);
  const card = await openApartment(page, 'РП интегратора', '501');
  const legacyBanner = banner(card);
  await expect(legacyBanner).toContainText('записи сервиса нет: автор и исполнитель неизвестны');
  await expect(legacyBanner.getByRole('button')).toHaveCount(0);
  await expect(card.locator('.service-history')).toHaveCount(0);
  const saved = await stored(page);
  expect(saved.services).toBeUndefined();
  expect(errors).toEqual([]);
});
