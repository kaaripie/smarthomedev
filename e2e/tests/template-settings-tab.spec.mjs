import { test, expect } from '@playwright/test';

// Карточка исполнительного устройства в редакторе: одна страница из трёх блоков, индивидуальные
// настройки – без отдельной вкладки: галочка и название слева, поле значения справа.
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const tree = (page) => page.getByRole('complementary', { name: 'Структура квартиры' });

async function openSwitch(page) {
  await tree(page)
    .getByRole('button', { name: /Верхний свет/ })
    .first()
    .click();
  const card = page.getByTestId('device-card');
  await expect(card).toBeVisible();
  return card;
}

test('карточка устройства: заголовок, подзаголовок, три блока без лишних полей и кнопок', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/#/objects/o1/templates/t1');
  await button(page, 'Новая версия шаблона').click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
  const card = await openSwitch(page);
  await expect(card.getByRole('heading', { name: 'S1 · Верхний свет', exact: true })).toBeVisible();
  await expect(card).toContainText('подключен к H1 ');
  await expect(card.getByRole('tab', { name: 'Индивидуальные настройки' })).toHaveCount(0);
  await expect(card.getByRole('tab', { name: 'Основное' })).toHaveCount(0);
  await expect(card).not.toContainText('Физическое устройство');
  await expect(card.getByRole('textbox', { name: 'Код', exact: true })).toHaveCount(0);
  await expect(button(card, 'Применить к черновику')).toHaveCount(0);
  await expect(button(card, 'Удалить устройство')).toBeVisible();
  // В демо-шаблоне одно головное устройство – поля выбора головного нет.
  await expect(card.getByRole('combobox', { name: 'Головное устройство' })).toHaveCount(0);
  for (const name of ['Название и комната', 'Тип и модель', 'Индивидуальные настройки'])
    await expect(card.getByRole('region', { name, exact: true })).toBeVisible();
  // Переключатель клавиш – сегменты, как в карточке наладки.
  const keys = card.getByRole('group', { name: 'Логические устройства', exact: true });
  const left = keys.getByRole('button', { name: /левая/i });
  const right = keys.getByRole('button', { name: /правая/i });
  await expect(left).toHaveAttribute('aria-pressed', 'true');
  await right.click();
  await expect(right).toHaveAttribute('aria-pressed', 'true');
  await expect(card.getByRole('heading', { name: 'S1 · Подсветка ниши', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('индивидуальные настройки: название у галочки, поле справа, отметка включает поле', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/#/objects/o1/templates/t1');
  await button(page, 'Новая версия шаблона').click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
  await openSwitch(page);
  const panel = page.getByTestId('settings-panel');
  await expect(panel).toBeVisible();
  await expect(panel).not.toContainText('Применять при наладке');
  const rows = panel.locator('.te-setting-row');
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i += 1) {
    const row = rows.nth(i);
    const box = row.getByRole('checkbox', { name: /^Применять при наладке: / });
    await expect(box).toHaveCount(1);
    const name = (await box.getAttribute('aria-label')).replace('Применять при наладке: ', '');
    const label = row.locator('label').filter({ hasText: name }).first();
    await expect(label).toBeVisible();
    const control = row.locator('.te-setting-control');
    await expect(control.getByRole('combobox').or(control.getByRole('spinbutton'))).toHaveCount(1);
    const left = await label.boundingBox();
    const right = await control.boundingBox();
    if ((await page.viewportSize()).width > 760) {
      expect(right.x).toBeGreaterThanOrEqual(left.x + left.width - 1);
      expect(Math.abs(right.y + right.height / 2 - (left.y + left.height / 2))).toBeLessThan(
        right.height,
      );
    }
  }
  const row = rows.first();
  const box = row.getByRole('checkbox');
  const field = row
    .locator('.te-setting-control')
    .getByRole('combobox')
    .or(row.locator('.te-setting-control').getByRole('spinbutton'));
  const wasOn = await box.isChecked();
  await expect(field).toBeEnabled({ enabled: wasOn });
  await row.locator('label').first().click();
  await expect(box).toBeChecked({ checked: !wasOn });
  await expect(field).toBeEnabled({ enabled: !wasOn });
  await expect(page.getByTestId('dirty-flag')).toHaveText('Есть несохранённые изменения');
  expect(errors).toEqual([]);
});

test('индивидуальные настройки: в опубликованной версии галочки и поля только для чтения', async ({
  page,
}) => {
  await page.goto('/#/objects/o1/templates/t1');
  await expect(page.getByText('Только чтение')).toBeVisible();
  await openSwitch(page);
  const panel = page.getByTestId('settings-panel');
  await expect(panel).not.toContainText('Применять при наладке');
  const before = await page.evaluate(() => JSON.stringify(localStorage));
  for (const box of await panel.getByRole('checkbox').all()) await expect(box).toBeDisabled();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).toBe(before);
});
