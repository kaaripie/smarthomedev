import { test, expect } from '@playwright/test';
import { settledDrawer } from '../helpers/drawer.mjs';
import { pickSelect } from '../helpers/select.mjs';
import { selectDemoActor } from '../helpers/demo-actor.mjs';

// Решения заказчика 15.12: Р-77, Р-111, Р-52, Р-110, Р-107.
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const shots = process.env.DECISIONS_SHOTS_DIR;
const shot = async (page, name) => {
  await page.screenshot({ path: `test-results/${name}`, fullPage: true });
  if (shots) await page.screenshot({ path: `${shots}/${name}`, fullPage: true });
};
const nav = (page) => page.getByRole('navigation', { name: 'Разделы объекта' });
const link = (page, name) => nav(page).getByRole('link', { name, exact: true });

async function start(page, actorId) {
  await page.goto('/');
  await expect(button(page, 'Обновить данные')).toBeEnabled();
  // Инженер – учётная запись демо по умолчанию.
  if (actorId !== 'engineer') await selectDemoActor(page, actorId);
}

async function openApartment(page, actorId, number) {
  await start(page, actorId);
  const all = page.getByRole('tab', { name: /^Все \(/ });
  if (await all.count()) await all.click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(number);
  await expect(button(page, 'Открыть')).toHaveCount(1);
  await button(page, 'Открыть').click();
  const dialog = await settledDrawer(page);
  await expect(dialog.getByRole('heading', { name: 'Квартира ' + number, exact: true })).toBeVisible();
  return dialog;
}

async function selectRow(page, number) {
  const box = page.getByRole('checkbox', { name: 'Выбрать квартиру ' + number, exact: true });
  await box.focus();
  await box.press('Space');
  await expect(box).toBeChecked();
}

test('Р-77: отгрузку оформляет только РП интегратора, администратор – только читает', async ({
  page,
}) => {
  await start(page, 'admin');
  await selectRow(page, '101');
  await expect(button(page, 'Подготовить передачу застройщику')).toHaveCount(0);
  await link(page, 'Отгрузки').click();
  const section = page.getByRole('region', { name: 'Отгрузки', exact: true });
  await expect(section).toBeVisible();
  await expect(button(section, 'Оформить отгрузку')).toHaveCount(0);
  await expect(section.getByRole('checkbox')).toHaveCount(0);
  await shot(page, 'shipments-admin-read-only.png');

  await selectDemoActor(page, 'rp');
  await expect(button(section, 'Оформить отгрузку')).toBeVisible();
  await shot(page, 'shipments-rp.png');
  await link(page, 'Квартиры').click();
  await selectRow(page, '101');
  await expect(button(page, 'Подготовить передачу застройщику')).toBeVisible();
});

test('Р-111: «Создать в реестре» есть у администратора и нет у РП интегратора', async ({ page }) => {
  await start(page, 'admin');
  await link(page, 'Пользователи').click();
  await button(page, 'Состав команды').click();
  const team = page.getByRole('dialog', { name: 'Состав команды · Объект 1', exact: true });
  await expect(button(team, 'Нет нужного сотрудника? Создать в реестре')).toBeVisible();
  await shot(page, 'team-admin-create.png');
  await button(team, 'Нет нужного сотрудника? Создать в реестре').click();
  const form = page.getByRole('dialog', { name: 'Создание сотрудника', exact: true });
  for (const role of ['РП интегратора', 'Инженер', 'Наладчик'])
    await expect(form.getByRole('checkbox', { name: role, exact: true })).toBeVisible();

  await start(page, 'rp');
  await link(page, 'Пользователи').click();
  await button(page, 'Состав команды').click();
  const rpTeam = page.getByRole('dialog', { name: 'Состав команды · Объект 1', exact: true });
  await expect(rpTeam.getByRole('row').first()).toBeVisible();
  await expect(button(rpTeam, 'Нет нужного сотрудника? Создать в реестре')).toHaveCount(0);
  await shot(page, 'team-rp-no-create.png');
});

test('Р-52: причина паузы сборки – из справочника, без неё приостановить нельзя', async ({
  page,
}) => {
  const dialog = await openApartment(page, 'w1', '201');
  await button(dialog, 'Приостановить').click();
  const confirm = button(dialog, 'Подтвердить действие');
  await expect(confirm).toBeDisabled();
  await expect(dialog.getByRole('textbox', { name: 'Причина паузы' })).toHaveCount(0);
  await dialog.getByRole('combobox', { name: 'Причина паузы', exact: true }).click();
  const options = page.getByRole('treeitem');
  await expect(options).toHaveText([
    'Нет оборудования',
    'Неисправность',
    'Решение инженера',
    'Прочее',
  ]);
  await shot(page, 'pause-reason-dictionary.png');
  await page.keyboard.press('Escape');
  await pickSelect(dialog, 'Причина паузы', 'Неисправность');
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByRole('status').filter({ hasText: 'Работа приостановлена.' })).toBeVisible();
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), 'smarthome-sdds-registry-v1'))
    .toContain('Неисправность');
  await shot(page, 'pause-reason-saved.png');
});

test('Р-110: «Работы» не видны наладчику и менеджеру застройщика', async ({ page }) => {
  for (const [actorId, visible] of [
    ['admin', true],
    ['rp', true],
    ['engineer', true],
    ['dev', true],
    ['w1', false],
    ['manager', false],
  ]) {
    await start(page, actorId);
    await expect(link(page, 'Квартиры')).toBeVisible();
    await expect(link(page, 'Работы'), actorId).toHaveCount(visible ? 1 : 0);
    if (actorId === 'w1') await shot(page, 'nav-tech-no-works.png');
  }
  await page.goto('/#/objects/o1/works');
  await expect(page.getByRole('heading', { name: 'Раздел недоступен' })).toBeVisible();
});

test('Р-107: использованный шаблон нельзя удалить, только архивировать', async ({ page }) => {
  await start(page, 'engineer');
  await link(page, 'Шаблоны').click();
  const family = page.getByRole('region', { name: 'Шаблон Однокомнатная', exact: true });
  await expect(button(family, 'Удалить шаблон')).toBeDisabled();
  await expect(button(family, 'Архивировать')).toBeEnabled();
  await shot(page, 'template-in-use-delete-disabled.png');
});
