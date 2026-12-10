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
