import { mkdir } from 'node:fs/promises';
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
const stageTabs = (page) =>
  card(page).getByRole('tablist', { name: 'Этапы наладки' }).getByRole('tab');
const SHOTS = process.env.INSTALL_SHOTS_DIR || '';
async function shot(page, name) {
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}
// Ярлык в «Статусе комплекта» – только «Проверен» (дата и автор – в шаге 6).
async function expectPlainBadge(page) {
  await expect(kitStatus(page).getByText('Проверен', { exact: true })).toBeVisible();
  await expect(kitStatus(page)).not.toContainText('МСК');
}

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
  await expect(panel).toContainText('Проверен · 18.11.2026, 11:40 МСК · Менеджер Демо');
  await expectPlainBadge(page);

  await page.goto('/');
  await selectDemoActor(page, 'rp');
  await page.goto('/#/objects/o1/apartments/a6');
  await expect(card(page).getByRole('tablist', { name: 'Этапы наладки' })).toBeVisible();
  await expect(installTab(page)).toHaveCount(0);
  await expectPlainBadge(page);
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
  await expectPlainBadge(page);
  await expect(card(page).getByRole('tabpanel')).toContainText(/Проверен · .+ МСК · Менеджер Демо/);

  await button(page, 'Вернуться в реестр').click();
  await expect(invite).toBeEnabled();
});

for (const actorId of ['manager', 'dev'])
  test(`${actorId}: после отметки «Монтаж подтверждён» шаг 6 остаётся открытым`, async ({
    page,
  }) => {
    await page.goto('/');
    await selectDemoActor(page, actorId);
    await page.goto('/#/objects/o1/apartments/a12');
    await installTab(page).click();
    const confirm = card(page)
      .getByRole('tabpanel')
      .getByRole('checkbox', { name: 'Монтаж подтверждён' });
    await confirm.click({ force: true });
    await expect(confirm).toBeChecked();
    // Команда меняет ревизию и перечитывает карточку – выбранный шаг не сбрасывается на «Упаковку».
    await expect(installTab(page)).toHaveAttribute('aria-selected', 'true');
    await expect(stageTabs(page).nth(4)).toHaveAttribute('aria-selected', 'false');
    await expect(card(page).getByRole('tabpanel')).toHaveAccessibleName('Проверка монтажа');
    await expect(card(page).getByText('Подтверждено 6 из 6')).toBeVisible();
    await shot(page, `${actorId}-step6-after-check`);
    // Снятие отметки тоже оставляет шаг 6.
    await confirm.click({ force: true });
    await expect(confirm).not.toBeChecked();
    await expect(installTab(page)).toHaveAttribute('aria-selected', 'true');
  });

test('квартира 303: отметка до «Взять себе» – после взятия «Пригласить» доступна и открывает диалог', async ({
  page,
}) => {
  await page.goto('/');
  await selectDemoActor(page, 'manager');
  const invite = button(page, 'Пригласить в квартиру 303');
  await page.goto('/#/objects/o1/apartments/a12');
  await installTab(page).click();
  const confirm = card(page)
    .getByRole('tabpanel')
    .getByRole('checkbox', { name: 'Монтаж подтверждён' });
  await confirm.click({ force: true });
  await expect(confirm).toBeChecked();
  await button(page, 'Вернуться в реестр').click();
  // Р-82: приглашение выпускает ответственный менеджер – причина сменилась с отметки на «Взять себе».
  await expect(invite).toBeDisabled();
  await expect(row(page, '303').locator(`[title="${INSTALL_NOT_CHECKED}"]`)).toHaveCount(0);
  await button(page, 'Взять себе квартиру 303').click();
  await expect(invite).toBeEnabled();
  await shot(page, 'manager-303-invite-enabled');
  await invite.click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

// Р-138, авто-выбор шага: отгруженный комплект («У застройщика») у dev и manager открывается
// на шаге 6 – с отметкой (302) и без (303), в том числе после перезагрузки; у ролей
// интегратора (РП, администратор) – активный этап «Упаковка».
for (const [actorId, expected] of [
  ['dev', 'Проверка монтажа'],
  ['manager', 'Проверка монтажа'],
  ['rp', 'Упаковка'],
  ['admin', 'Упаковка'],
]) {
  test(`${actorId}: отгруженные 302 и 303 после перезагрузки открыты на «${expected}»`, async ({
    page,
  }) => {
    await page.goto('/');
    await selectDemoActor(page, actorId);
    for (const rowId of ['a6', 'a12']) {
      await page.goto(`/#/objects/o1/apartments/${rowId}`);
      await page.reload();
      const selected = card(page)
        .getByRole('tablist', { name: 'Этапы наладки' })
        .getByRole('tab', { selected: true });
      await expect(selected).toHaveCount(1);
      await expect(selected).toContainText(expected);
      await expect(card(page).getByRole('tabpanel')).toHaveAccessibleName(expected);
      if (['rp', 'admin'].includes(actorId)) await expect(installTab(page)).toHaveCount(0);
      await shot(page, `${actorId}-${rowId}-reload`);
    }
  });
}
