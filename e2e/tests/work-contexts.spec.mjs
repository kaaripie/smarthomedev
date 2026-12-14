import { test, expect } from '@playwright/test';
import { freshCabinetState } from '../../frontend/src/demo/initial-state.ts';
import { settledDrawer } from '../helpers/drawer.mjs';
import { pickSelect } from '../helpers/select.mjs';
import { selectDemoActor } from '../helpers/demo-actor.mjs';

// Карточка во всех контекстах: доработка (502), сервис (501), пауза (402). Плашка блокировки,
// основание работ, полная карточка этапов и единый стиль кнопок паузы и продолжения.
const KEY = 'smarthome-sdds-registry-v1';
const BASIS = 'Заменить выключатель S2 в детской: брак клавиши, обнаружен на приёмке';
const STAGES = ['Подготовка', 'Головные устройства', 'Устройства', 'Проверка комплекта', 'Упаковка'];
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
  await expect(dialog.getByRole('heading', { name: 'Квартира ' + number, exact: true })).toBeVisible();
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
  for (const title of STAGES) await expect(steps.getByRole('tab', { name: new RegExp(title) })).toBeVisible();
  await steps.getByRole('tab', { name: /Головные устройства/ }).click();
  await expect(dialog.getByRole('region', { name: 'Головная позиция H1', exact: true })).toBeVisible();
  await steps.getByRole('tab', { name: /^\d?\s*Устройства/ }).click();
  await expect(dialog.getByRole('region', { name: /^Позиция / }).first()).toBeVisible();
  await steps.getByRole('tab', { name: /Проверка комплекта/ }).click();
  await expect(dialog.getByRole('region', { name: 'Карточка наладки' })).toContainText('Итоговое количество');
}

test('доработка 502: основание в шапке, плашка OTHER_ACTIVE_APARTMENT со ссылкой на 402', async ({ page }) => {
  test.setTimeout(90000);
  await resume402(page);
  const dialog = await openApartment(page, 'w2', '502', { reload: false });
  const basis = dialog.getByRole('region', { name: 'Основание работ' });
  await expect(basis).toContainText(BASIS);
  await expect(basis).toContainText('Назначил: РП Демо · 18.11.2026, 13:30');
  const rework = dialog.getByRole('region', { name: 'Доработка' });
  await expect(rework).toContainText('Передал: РП Демо · 18.11.2026, 13:30');
  await expect(rework).not.toContainText('Передал: .');
  const note = dialog.getByRole('note', { name: 'Продолжить нельзя' });
  await expect(note).toHaveAttribute('data-code', 'OTHER_ACTIVE_APARTMENT');
  await expect(note).toContainText('Продолжить нельзя: сначала завершите или приостановите квартиру 402.');
  await expect(note).toContainText('Снимает: наладчик');
  await expect(button(rework, 'Начать доработку')).toBeDisabled();
  // В доработке общая пауза шапки не дублирует блок «Доработка».
  await expect(dialog.getByRole('group', { name: 'Управление сборкой' })).toHaveCount(0);
  await shot(page, 'rework-502-blocked.png');
  await button(note, 'Открыть квартиру 402').click();
  const other = await settledDrawer(page);
  await expect(other.getByRole('heading', { name: 'Квартира 402', exact: true })).toBeVisible();
});

test('доработка 502: секция одна, карточка целиком, «Приостановить доработку» – DangerButton', async ({ page }) => {
  test.setTimeout(90000);
  const dialog = await openApartment(page, 'w2', '502');
  await expect(dialog.getByRole('note', { name: 'Продолжить нельзя' })).toHaveCount(0);
  await button(dialog, 'Начать доработку').click();
  const rework = dialog.getByRole('region', { name: 'Доработка' });
  await expect(rework).toHaveCount(1);
  await expect(rework.getByRole('heading', { name: 'Доработка · В работе' })).toBeVisible();
  await expect(page.getByText('Состояние комплекта изменилось')).toHaveCount(0);
  await expectDanger(button(rework, 'Приостановить доработку'));
  const select = rework.locator('.return-pause-select');
  const width = await select.evaluate((el) => el.getBoundingClientRect().width);
  expect(width).toBeLessThanOrEqual(320);
  await expect(dialog.getByRole('region', { name: 'Основание работ' })).toContainText(BASIS);
  await expectFullCard(dialog);
  await dialog.getByRole('tab', { name: /Головные устройства/ }).click();
  await shot(page, 'rework-502-card.png');
  // Пауза и продолжение доработки: продолжить – основная кнопка.
  await pickSelect(rework, 'Причина паузы', 'Нет оборудования');
  await button(rework, 'Приостановить доработку').click();
  await expect(rework.getByRole('heading', { name: 'Доработка · Пауза' })).toBeVisible();
  await expectAccent(button(rework, 'Продолжить доработку'));
});

test('сервис 501: карточка целиком, этапы видны; пауза – DangerButton, продолжение – accent', async ({ page }) => {
  test.setTimeout(90000);
  const dialog = await openApartment(page, 'w1', '501');
  await button(dialog, 'Начать работу по сервису').click();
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
  await expect(dialog.getByRole('region', { name: 'Головная позиция H1', exact: true })).toBeVisible();
  await expect(dialog.getByRole('note', { name: 'Только просмотр' })).toContainText('Только просмотр:');
  await expect(dialog.getByRole('checkbox', { name: 'Совпадают' })).toBeDisabled();
});

test('без основания доработку выполнять нельзя: плашка WORK_REASON_REQUIRED, снимает администратор или РП', async ({ page }) => {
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
  const note = dialog.getByRole('note', { name: 'Продолжить нельзя' });
  await expect(note).toHaveAttribute('data-code', 'WORK_REASON_REQUIRED');
  await expect(note).toContainText('не указано основание работ');
  await expect(note).toContainText('Снимает: администратор или РП.');
  await expect(dialog.getByRole('region', { name: 'Основание работ' })).toContainText('Основание не указано');
  await expect(button(dialog, 'Начать доработку')).toBeDisabled();
});
