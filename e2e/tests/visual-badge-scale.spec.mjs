import { test, expect } from '@playwright/test';

const height = async (item, px) => {
  await expect(item).toBeVisible();
  await expect.poll(async () => Math.round((await item.boundingBox()).height)).toBe(px);
};

test('Квартиры: основные бейджи 24 px, бейдж применения версии 16 px', async ({ page }) => {
  await page.goto('/');
  const table = page.getByRole('table').first();
  const row = table.getByRole('row').filter({ hasText: 'Применён' }).first();
  await height(row.locator('.registry-badges > :last-child').filter({ hasText: /^Применён$/ }), 16);
  await height(
    row
      .getByRole('cell')
      .filter({ hasText: /^Не отгружен$/ })
      .locator(':scope > *')
      .first(),
    24,
  );
  await height(row.getByRole('button', { name: 'Открыть' }), 24);
});

// Р-120: кнопки строк реестра – один размер (TableButton, 24 px) у всех ролей.
const actor = async (page, name) => {
  await page.locator('.role').getByRole('combobox').click();
  await page.getByRole('tree').getByText(name, { exact: true }).click();
};
// Р-95 (18.12): реестр застройщика с несколькими кнопками строки – только у менеджера.
for (const name of ['Менеджер застройщика']) {
  test(`${name}: кнопки строк реестра 24 px`, async ({ page }) => {
    await page.goto('/');
    await actor(page, name);
    const row = page.getByRole('table').first().getByRole('row').filter({ hasText: '302' });
    const buttons = row.getByRole('button');
    await expect(buttons.first()).toBeVisible();
    const count = await buttons.count();
    expect(count).toBeGreaterThan(1);
    for (let i = 0; i < count; i += 1) await height(buttons.nth(i), 24);
  });
}

// Р-119: одна строка фильтров у всех ролей – поиск, три селекта, кнопки; второй строки нет.
const filterRows = [
  ['Инженер', ['Статус комплекта', 'Исполнитель', 'Шаблон'], ['Сбросить фильтры']],
  // Р-95 (18.12): администратор – фильтры реестра интегратора.
  ['Администратор', ['Статус комплекта', 'Исполнитель', 'Шаблон'], ['Сбросить фильтры']],
  [
    'Менеджер застройщика',
    // ВОП-21 закрыт: «Только мои» у менеджера нет – это пункт «Мои квартиры» в «Ответственный менеджер».
    ['Статус комплекта', 'Статус приглашения', 'Ответственный менеджер'],
    ['Сбросить фильтры'],
  ],
];
for (const [name, selects, buttons] of filterRows) {
  test(`${name}: фильтры реестра – одна строка на 1440`, async ({ page }) => {
    await page.goto('/');
    if (name !== 'Инженер') await actor(page, name);
    const filters = page.getByRole('region', { name: 'Фильтры' });
    await expect(filters.getByRole('combobox')).toHaveCount(selects.length);
    for (const [index, label] of selects.entries())
      await expect(filters.getByRole('combobox').nth(index)).toHaveAccessibleName(label);
    await expect(filters.getByRole('button')).toHaveText(buttons);
    await expect(page.getByText('Дополнительные фильтры')).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Состояние шаблона в квартире' })).toHaveCount(
      0,
    );
    const tops = await filters
      .locator('.filters > *')
      .evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)));
    expect(tops.length).toBe(1 + selects.length + buttons.length);
    expect(new Set(tops).size).toBe(1);
  });
}
