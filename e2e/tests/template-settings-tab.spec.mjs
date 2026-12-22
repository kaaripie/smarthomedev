import { test, expect } from '@playwright/test';

// Вкладка «Индивидуальные настройки»: галочка и название слева, поле значения справа,
// без повторяющейся подписи «Применять при наладке».
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const tree = (page) => page.getByRole('complementary', { name: 'Структура квартиры' });

async function openSettings(page) {
  await tree(page)
    .getByRole('button', { name: /Верхний свет/ })
    .first()
    .click();
  await page.getByRole('tab', { name: 'Индивидуальные настройки', exact: true }).click();
  const panel = page.getByTestId('settings-panel');
  await expect(panel).toBeVisible();
  return panel;
}

test('индивидуальные настройки: название у галочки, поле справа, отметка включает поле', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/#/objects/o1/templates/t1');
  await button(page, 'Новая версия шаблона').click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
  const panel = await openSettings(page);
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
  const panel = await openSettings(page);
  await expect(panel).not.toContainText('Применять при наладке');
  const before = await page.evaluate(() => JSON.stringify(localStorage));
  for (const box of await panel.getByRole('checkbox').all()) await expect(box).toBeDisabled();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).toBe(before);
});
