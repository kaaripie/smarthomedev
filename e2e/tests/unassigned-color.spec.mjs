import { test, expect } from '@playwright/test';

// «Не назначен» в колонке «Исполнитель» и в карточке квартиры – цвет SDDS --text-secondary,
// имена исполнителей – основным цветом (AssigneeName).
const secondary = (page) =>
  page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--text-secondary)';
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
const color = (locator) => locator.evaluate((el) => getComputedStyle(el).color);

test('«Не назначен» у исполнителя – вторичный цвет в реестре и карточке', async ({ page }) => {
  await page.goto('/');
  const expected = await secondary(page);
  const table = page.getByRole('table').first();
  const row = (n) => table.getByRole('row').filter({ hasText: new RegExp(`^\\s*${n}`) });
  const cell = row('101')
    .locator('.unassigned')
    .filter({ hasText: /^Не назначен$/ });
  await expect(cell).toHaveCount(1);
  expect(await color(cell)).toBe(expected);
  const named = row('201')
    .getByRole('cell')
    .filter({ hasText: /^Наладчик 1$/ });
  await expect(named).toHaveCount(1);
  expect(await color(named)).not.toBe(expected);
  await row('101').getByRole('button', { name: 'Открыть', exact: true }).click();
  const card = page.locator('.installer-status small .unassigned');
  await expect(card).toHaveText('Не назначен');
  expect(await color(card)).toBe(expected);
});
