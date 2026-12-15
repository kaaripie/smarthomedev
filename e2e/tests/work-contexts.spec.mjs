import { test, expect } from '@playwright/test';
import { freshCabinetState } from '../../frontend/src/demo/initial-state.ts';
import { settledDrawer } from '../helpers/drawer.mjs';
import { pickSelect } from '../helpers/select.mjs';
import { selectDemoActor } from '../helpers/demo-actor.mjs';

// Карточка во всех контекстах: доработка (502), сервис (501), пауза (402). Плашка блокировки,
// основание работ, полная карточка этапов и единый стиль кнопок паузы и продолжения.
const KEY = 'smarthome-sdds-registry-v1';
const BASIS = 'Заменить выключатель S2 в детской: брак клавиши, обнаружен на приёмке';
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

async function resume402(page) {
  const dialog = await openApartment(page, 'w2', '402');
  const resume = button(dialog, 'Продолжить работу');
  await expectAccent(resume);
  await resume.click();
  await button(dialog, 'Подтвердить действие').click();
  await expect(page.getByRole('status').filter({ hasText: 'Работа продолжена.' })).toBeVisible();
  await expectDanger(dialog.getByRole('button', { name: /^Приостановить( работу)?$/ }).first());
  await button(dialog, 'Вернуться в реестр').click();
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

test('доработка 502: основание в шапке, плашка OTHER_ACTIVE_APARTMENT со ссылкой на 402', async ({
  page,
}) => {
  test.setTimeout(90000);
  await resume402(page);
  const dialog = await openApartment(page, 'w2', '502', { reload: false });
  // Основание доработки – внутри единого блока «Доработка», отдельного «Основания работ» нет.
  await expect(dialog.getByRole('region', { name: 'Основание работ' })).toHaveCount(0);
  const rework = dialog.getByRole('region', { name: 'Доработка' });
  await expect(rework).toContainText(BASIS);
  await expect(rework).toContainText('Передал: РП Демо · 18.11.2026, 13:30');
  await expect(rework).not.toContainText('Передал: .');
  // Доработка ещё не начата: плашка говорит «Начать нельзя», строки «Только просмотр» нет.
  const note = dialog.getByRole('note', { name: 'Начать нельзя' });
  await expect(note).toHaveAttribute('data-code', 'OTHER_ACTIVE_APARTMENT');
  await expect(note).toContainText(
    'Начать нельзя: сначала завершите или приостановите квартиру 402.',
  );
  await expect(dialog.getByRole('note', { name: 'Только просмотр' })).toHaveCount(0);
  await expect(note).toContainText('Снимает: наладчик');
  await expect(button(rework, 'Начать доработку')).toBeDisabled();
  // В доработке общая пауза шапки не дублирует блок «Доработка».
  await expect(dialog.getByRole('group', { name: 'Управление сборкой' })).toHaveCount(0);
  await shot(page, 'rework-502-blocked.png');
  await button(note, 'Открыть квартиру 402').click();
  const other = await settledDrawer(page);
  await expect(other.getByRole('heading', { name: 'Квартира 402', exact: true })).toBeVisible();
});

test('доработка 502: секция одна, карточка целиком, «Приостановить доработку» – DangerButton', async ({
  page,
}) => {
  test.setTimeout(90000);
  const dialog = await openApartment(page, 'w2', '502');
  await expect(dialog.getByRole('note', { name: 'Начать нельзя' })).toHaveCount(0);
  // Р-114: «Начать доработку» – основная кнопка.
  await expectAccent(button(dialog, 'Начать доработку'));
  await button(dialog, 'Начать доработку').click();
  const rework = dialog.getByRole('region', { name: 'Доработка' });
  await expect(rework).toHaveCount(1);
  await expect(rework.getByRole('heading', { name: 'Доработка · в работе' })).toBeVisible();
  await expect(page.getByText('Состояние комплекта изменилось')).toHaveCount(0);
  await expectDanger(button(rework, 'Приостановить доработку'));
  const select = rework.locator('.return-pause-select');
  const width = await select.evaluate((el) => el.getBoundingClientRect().width);
  expect(width).toBeLessThanOrEqual(320);
  await expect(rework).toContainText(BASIS);
  await expectFullCard(dialog);
  await dialog.getByRole('tab', { name: /Головные устройства/ }).click();
  await shot(page, 'rework-502-card.png');
  // Пауза и продолжение доработки: продолжить – основная кнопка.
  await pickSelect(rework, 'Причина паузы', 'Нет оборудования');
  await button(rework, 'Приостановить доработку').click();
  await expect(rework.getByRole('heading', { name: 'Доработка · пауза' })).toBeVisible();
  await expectAccent(button(rework, 'Продолжить доработку'));
});

test('сервис 501: карточка целиком, этапы видны; пауза – DangerButton, продолжение – accent', async ({
  page,
}) => {
  test.setTimeout(90000);
  const dialog = await openApartment(page, 'w1', '501');
  // SRV-103 по 501 в демо-сиде уже начата (Наладчик 1).
  await expectDanger(button(dialog, 'Приостановить работу'));
  await expectFullCard(dialog);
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

test('без основания доработку выполнять нельзя: плашка WORK_REASON_REQUIRED, снимает администратор или РП', async ({
  page,
}) => {
  const state = freshCabinetState();
  state.rows.find((r) => r.id === 'a10').returnToWork.basis = '   ';
  await page.addInitScript(
    ({ key, value }) => {
      if (!sessionStorage.getItem('reason-seeded')) {
        localStorage.setItem(key, JSON.stringify(value));
        sessionStorage.setItem('reason-seeded', '1');
      }
    },
    { key: KEY, value: state },
  );
  const dialog = await openApartment(page, 'w2', '502');
  const note = dialog.getByRole('note', { name: 'Начать нельзя' });
  await expect(note).toHaveAttribute('data-code', 'WORK_REASON_REQUIRED');
  await expect(note).toContainText('не указано основание работ');
  await expect(note).toContainText('Снимает: администратор или РП.');
  await expect(dialog.getByRole('region', { name: 'Доработка' })).toContainText(
    'Основание не указано',
  );
  await expect(button(dialog, 'Начать доработку')).toBeDisabled();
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

test('бейджи доработки 502: назначена – «Собран» + «Нужна доработка», в работе и на паузе – один бейдж; реестр = карточка', async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.goto('/');
  await expectBadges(page, '502', 'Собран Нужна доработка');
  let dialog = await openApartment(page, 'w2', '502', { reload: false });
  await button(dialog, 'Начать доработку').click();
  await expect(dialog.getByRole('heading', { name: 'Доработка · в работе' })).toBeVisible();
  await button(dialog, 'Вернуться в реестр').click();
  await expectBadges(page, '502', 'Доработка');
  dialog = await openApartment(page, 'w2', '502', { reload: false });
  const rework = dialog.getByRole('region', { name: 'Доработка' });
  await pickSelect(rework, 'Причина паузы', 'Нет оборудования');
  await button(rework, 'Приостановить доработку').click();
  await expect(rework.getByRole('heading', { name: 'Доработка · пауза' })).toBeVisible();
  await expect(rework).toContainText('Причина паузы: Нет оборудования');
  await button(dialog, 'Вернуться в реестр').click();
  await expectBadges(page, '502', 'Доработка · пауза');
  // Сервис не меняется: «Собран» + «Сервис».
  await expectBadges(page, '501', 'Собран Сервис');
});

test('карточка без дублей: основание и «Передал» – ровно один раз (доработка 502, сервис 501)', async ({
  page,
}) => {
  test.setTimeout(90000);
  let dialog = await openApartment(page, 'w2', '502');
  for (const started of [false, true]) {
    if (started) await button(dialog, 'Начать доработку').click();
    await expect(dialog.getByRole('region', { name: 'Доработка' })).toHaveCount(1);
    const text = await dialog.innerText();
    expect(count(text, BASIS)).toBe(1);
    expect(count(text, 'Передал')).toBe(1);
    expect(count(text, 'Наладчик 2')).toBe(1);
    expect(count(text, 'RET-502-1')).toBe(1);
    expect(count(text, 'Назначил')).toBe(0);
    expect(count(text, 'Обоснование:')).toBe(0);
  }
  await dialog.getByRole('tab', { name: /Головные устройства/ }).click();
  await shot(page, 'rework-502-block.png');
  if (process.env.REPLACE_SHOTS_DIR)
    await page.screenshot({
      path: `${process.env.REPLACE_SHOTS_DIR}/rework-502-block.png`,
      fullPage: true,
    });
  dialog = await openApartment(page, 'w1', '501');
  // SRV-103 по 501 в демо-сиде уже начата (Наладчик 1).
  await expect(button(dialog, 'Приостановить работу')).toBeVisible();
  // Один блок заявки: статус, основание, кто передал, наладчик и кнопки.
  const request = dialog.getByRole('status', { name: 'Сервис', exact: true });
  const own = await request.innerText();
  expect(count(own, 'Не срабатывает датчик протечки в ванной.')).toBe(1);
  expect(count(own, 'Передал:')).toBe(1);
  expect(own).toContain('Исполняется');
  await expect(button(request, 'Приостановить работу')).toBeVisible();
  const text = await dialog.innerText();
  expect(count(text, 'Не срабатывает датчик протечки в ванной.')).toBe(1);
  expect(count(text, 'Передал: Застройщик Демо · Застройщик · 25.11.2026')).toBe(1);
  // Наладчик заявки – одна строка; атрибуция выполненных шагов («Наладчик 1 · дата») – не дубль.
  expect(count(text, 'Наладчик: Наладчик 1')).toBe(1);
  expect(count(text, 'SRV-103')).toBe(1);
  if (process.env.REPLACE_SHOTS_DIR)
    await page.screenshot({
      path: `${process.env.REPLACE_SHOTS_DIR}/service-501-block.png`,
      fullPage: true,
    });
});
