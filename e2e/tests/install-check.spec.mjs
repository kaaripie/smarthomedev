import { test, expect } from '@playwright/test';
import { selectDemoActor } from '../helpers/demo-actor.mjs';
import { INSTALL_NOT_CHECKED } from '../../frontend/src/install_check/install-check.ts';

// Р-138 «Проверка монтажа»: шаг карточки у стороны застройщика; приглашение – только после отметки.
const button = (page, name) => page.getByRole('button', { name, exact: true });
const row = (page, number) =>
  page.getByRole('row').filter({
    has: page.getByRole('checkbox', { name: `Выбрать квартиру ${number}`, exact: true }),
  });
const card = (page) => page.getByRole('region', { name: 'Карточка наладки', exact: true });
const installTab = (page) =>
  card(page)
    .getByRole('tablist', { name: 'Этапы наладки' })
    .getByRole('tab', { name: 'Проверка монтажа', exact: true });

const kitStatus = (page) => page.getByRole('group', { name: 'Статус комплекта', exact: true });

test('менеджер: шаг «Проверка монтажа» есть, у РП интегратора – нет; ярлык «Проверен» у всех', async ({
  page,
}) => {
  await page.goto('/');
  await selectDemoActor(page, 'manager');
  await page.goto('/#/objects/o1/apartments/a6');
  await installTab(page).click();
  const panel = card(page).getByRole('tabpanel');
  await expect(panel).toHaveAccessibleName('Проверка монтажа');
  await expect(panel.getByRole('checkbox', { name: 'Монтаж подтверждён' })).toBeChecked();
  await expect(panel.getByRole('button', { name: 'Скачать документацию' })).toBeVisible();
  await expect(kitStatus(page)).toContainText('Проверен · 18.11.2026, 11:40 МСК · Менеджер Демо');

  await page.goto('/');
  await selectDemoActor(page, 'rp');
  await page.goto('/#/objects/o1/apartments/a6');
  await expect(card(page).getByRole('tablist', { name: 'Этапы наладки' })).toBeVisible();
  await expect(installTab(page)).toHaveCount(0);
  await expect(kitStatus(page)).toContainText('Проверен · 18.11.2026, 11:40 МСК · Менеджер Демо');
});

test('приглашение без отметки «Монтаж подтверждён» недоступно с причиной; после отметки – доступно', async ({
  page,
}) => {
  await page.goto('/');
  await selectDemoActor(page, 'manager');
  await button(page, 'Взять себе квартиру 303').click();
  await expect(row(page, '303')).toContainText('Менеджер Демо (это вы)');
  const invite = button(page, 'Пригласить в квартиру 303');
  await expect(invite).toBeDisabled();
  await expect(row(page, '303').locator(`[title="${INSTALL_NOT_CHECKED}"]`)).toHaveCount(1);

  await page.goto('/#/objects/o1/apartments/a12');
  await installTab(page).click();
  const confirm = card(page)
    .getByRole('tabpanel')
    .getByRole('checkbox', { name: 'Монтаж подтверждён' });
  await expect(confirm).not.toBeChecked();
  await confirm.click({ force: true });
  await expect(confirm).toBeChecked();
  await expect(kitStatus(page)).toContainText(/Проверен · .+ · Менеджер Демо/);

  await button(page, 'Вернуться в реестр').click();
  await expect(invite).toBeEnabled();
});
