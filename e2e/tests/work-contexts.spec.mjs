import { test, expect } from '@playwright/test';
import { settledDrawer } from '../helpers/drawer.mjs';
import { pickSelect } from '../helpers/select.mjs';
import { selectDemoActor } from '../helpers/demo-actor.mjs';

// Карточка во всех контекстах: возвращённая в работу сборка (502, Р-130), сервис (501), пауза (402). Плашка блокировки,
// основание работ, полная карточка этапов и единый стиль кнопок паузы и продолжения.
const REASON = 'Замечание ОТК: перепроверить головные';
const STAGES = [
  'Подготовка',
  'Головные устройства',
  'Устройства',
  'Проверка комплекта',
  'Упаковка',
];
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const shots = process.env.PAUSE_SHOTS_DIR;
const shot = async (page, name) => {
  await page.screenshot({ path: `test-results/${name}`, fullPage: true });
  if (shots) await page.screenshot({ path: `${shots}/${name}`, fullPage: true });
};

async function openApartment(page, actorId, number, { reload = true } = {}) {
  if (reload) await page.goto('/');
  await expect(button(page, 'Обновить данные')).toBeEnabled();
  await selectDemoActor(page, actorId);
  const all = page.getByRole('tab', { name: /^Все \(/ });
  if (await all.count()) await all.click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(number);
  await expect(button(page, 'Открыть')).toHaveCount(1);
  await button(page, 'Открыть').click();
  const dialog = await settledDrawer(page);
  await expect(
    dialog.getByRole('heading', { name: 'Квартира ' + number, exact: true }),
  ).toBeVisible();
  return dialog;
}

/** Кнопка паузы – DangerButton, продолжения – основная (accent, заливка --surface-accent). */
async function expectDanger(locator) {
  await expect(locator).toHaveClass(/cab-danger-button/);
}
async function expectAccent(locator) {
  await expect(locator).not.toHaveClass(/cab-danger-button/);
  const [background, accent] = await locator.evaluate((el) => {
    const probe = document.createElement('div');
    probe.style.background = 'var(--surface-accent)';
    document.body.append(probe);
    const value = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [getComputedStyle(el).backgroundColor, value];
  });
  expect(background).toBe(accent);
}

async function expectFullCard(dialog) {
  const steps = dialog.getByRole('tablist').filter({ hasText: 'Подготовка' }).first();
  for (const title of STAGES)
    await expect(steps.getByRole('tab', { name: new RegExp(title) })).toBeVisible();
  await steps.getByRole('tab', { name: /Головные устройства/ }).click();
  await expect(
    dialog.getByRole('region', { name: 'Головная позиция H1', exact: true }),
  ).toBeVisible();
  await steps.getByRole('tab', { name: /^\d?\s*Устройства/ }).click();
  await expect(dialog.getByRole('region', { name: /^Позиция / }).first()).toBeVisible();
  await steps.getByRole('tab', { name: /Проверка комплекта/ }).click();
  await expect(dialog.getByRole('region', { name: 'Карточка наладки' })).toContainText(
    'Итоговое количество',
  );
}

/** Р-130: инженер возвращает собранный 502 в работу на выбранный этап (по умолчанию «Упаковка»). */
async function return502(page, stage) {
  const dialog = await openApartment(page, 'engineer', '502');
  await button(dialog, 'Вернуть в работу').click();
  const form = page.getByRole('dialog', { name: /Вернуть в работу · квартира 502/ });
  await form.getByRole('textbox', { name: 'Причина возврата', exact: true }).fill(REASON);
  if (stage) await pickSelect(form, 'Вернуть на этап', stage);
  await button(form, 'Продолжить').click();
  await button(
    page.getByRole('dialog', { name: 'Вернуть квартиру 502 в работу?' }),
    'Вернуть в работу',
  ).click();
  await expect(dialog.getByRole('group', { name: 'Статус комплекта' })).toContainText('В работе');
  await button(dialog, 'Вернуться в реестр').click();
}

test('возвращённый 502: обычная сборка, карточка целиком; пауза – DangerButton, продолжение – accent', async ({
  page,
}) => {
  test.setTimeout(90000);
  await return502(page, 'Головные устройства');
  const dialog = await openApartment(page, 'w2', '502', { reload: false });
  // Отдельного блока доработки и основания работ нет: это начатая сборка (Р-130).
  await expect(dialog.getByRole('region', { name: 'Доработка' })).toHaveCount(0);
  await expect(dialog.getByRole('region', { name: 'Основание работ' })).toHaveCount(0);
  await expect(dialog.getByRole('note', { name: 'Начать нельзя' })).toHaveCount(0);
  const pause = dialog.getByRole('button', { name: /^Приостановить( работу)?$/ }).first();
  await expectDanger(pause);
  await expectFullCard(dialog);
  await dialog.getByRole('tab', { name: /Головные устройства/ }).click();
  await shot(page, 'returned-502-card.png');
  await pause.click();
  await pickSelect(dialog, 'Причина паузы', 'Нет оборудования');
  await button(dialog, 'Подтвердить действие').click();
  await expectAccent(button(dialog, 'Продолжить работу'));
});

test('сервис 501 (К13): карточка целиком, этапы видны; продолжение – accent, пауза – DangerButton', async ({
  page,
}) => {
  test.setTimeout(90000);
  // Р-131: лимит общий – сначала Наладчик 1 приостанавливает свою сборку 201.
  const own = await openApartment(page, 'w1', '201');
  await own
    .getByRole('button', { name: /^Приостановить( работу)?$/ })
    .first()
    .click();
  await pickSelect(own, 'Причина паузы', 'Нет оборудования');
  await button(own, 'Подтвердить действие').click();
  await expect(button(own, 'Продолжить работу')).toBeVisible();
  await button(own, 'Вернуться в реестр').click();
  const dialog = await openApartment(page, 'w1', '501', { reload: false });
  // SRV-103 по 501 в демо-сиде приостановлен (К13, Наладчик 1).
  await expectAccent(button(dialog, 'Продолжить работу'));
  await expectFullCard(dialog);
  await button(dialog, 'Продолжить работу').click();
  await expectDanger(button(dialog, 'Приостановить работу'));
  await dialog.getByRole('tab', { name: /Головные устройства/ }).click();
  await shot(page, 'service-501-card.png');
  await button(dialog, 'Приостановить работу').click();
  const modal = page.getByRole('dialog', { name: 'Приостановить работу' });
  await pickSelect(modal, 'Причина паузы', 'Нет оборудования');
  await button(modal, 'Подтвердить').click();
  await expectAccent(button(dialog, 'Продолжить работу'));
});

test('не исполнитель видит все этапы только для чтения с причиной', async ({ page }) => {
  const dialog = await openApartment(page, 'rp', '402');
  await dialog.getByRole('tab', { name: /Головные устройства/ }).click();
  await expect(
    dialog.getByRole('region', { name: 'Головная позиция H1', exact: true }),
  ).toBeVisible();
  await expect(dialog.getByRole('note', { name: 'Только просмотр' })).toContainText(
    'Только просмотр:',
  );
  await expect(dialog.getByRole('checkbox', { name: 'Совпадают' })).toBeDisabled();
});

const count = (text, part) => text.split(part).length - 1;
const kitText = (scope) =>
  scope.getByRole('group', { name: 'Статус комплекта' }).first().innerText();
const norm = (text) => text.replace(/\s+/g, ' ').trim();

/** Бейджи комплекта в строке реестра и в шапке карточки совпадают. */
async function expectBadges(page, number, expected) {
  const dialog = await openApartment(page, 'w2', number, { reload: false });
  expect(norm(await kitText(dialog))).toBe(expected);
  await button(dialog, 'Вернуться в реестр').click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(number);
  expect(norm(await kitText(page.getByRole('main')))).toBe(expected);
}

test('бейджи возвращённого 502: «Собран» → «В работе» → «Приостановлен»; реестр = карточка', async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.goto('/');
  await expectBadges(page, '502', 'Собран');
  await return502(page);
  await expectBadges(page, '502', 'В работе');
  const dialog = await openApartment(page, 'w2', '502', { reload: false });
  await dialog
    .getByRole('button', { name: /^Приостановить( работу)?$/ })
    .first()
    .click();
  await pickSelect(dialog, 'Причина паузы', 'Нет оборудования');
  await button(dialog, 'Подтвердить действие').click();
  await expect(button(dialog, 'Продолжить работу')).toBeVisible();
  await button(dialog, 'Вернуться в реестр').click();
  await expectBadges(page, '502', 'Приостановлен');
  // Сервис не меняется: «Собран» + «Сервис».
  await expectBadges(page, '501', 'Собран Сервис');
});

test('карточка без дублей: описание работ и «Вернул в работу» – ровно один раз (сервис 501)', async ({
  page,
}) => {
  test.setTimeout(90000);
  const dialog = await openApartment(page, 'w1', '501');
  // SRV-103 по 501 в демо-сиде приостановлен (Наладчик 1).
  const request = dialog.getByRole('status', { name: 'Сервис', exact: true });
  await expect(request).toContainText('Приостановлен');
  const own = await request.innerText();
  expect(count(own, 'Не срабатывает датчик протечки в ванной.')).toBe(1);
  expect(count(own, 'Вернул в работу:')).toBe(1);
  await expect(button(request, 'Продолжить работу')).toBeVisible();
  // Описание работ – в плашке сервиса; уведомление наладчику повторяет его один раз.
  const text = await dialog.innerText();
  expect(count(text, 'Не срабатывает датчик протечки в ванной.')).toBeLessThanOrEqual(2);
  expect(count(text, 'Вернул в работу:')).toBe(1);
  expect(count(text, 'SRV-103')).toBe(1);
  if (process.env.REPLACE_SHOTS_DIR)
    await page.screenshot({
      path: `${process.env.REPLACE_SHOTS_DIR}/service-501-block.png`,
      fullPage: true,
    });
});
