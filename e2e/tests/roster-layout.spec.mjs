import { test, expect } from '@playwright/test';

test('Все сотрудники: действия в одну строку на планшете', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/');
  await page.locator('.role').getByRole('combobox').click();
  await page.getByRole('tree').getByText('Администратор', { exact: true }).click();
  await page.getByRole('link', { name: 'Пользователи', exact: true }).click();
  await page.getByRole('button', { name: 'Все сотрудники', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Все сотрудники', exact: true })).toBeVisible();
  const groups = page.getByRole('table').locator('td .uo-actions');
  await expect(groups.first()).toBeVisible();
  const offsets = await groups.evaluateAll((nodes) =>
    nodes.flatMap((node) => {
      const boxes = Array.from(node.querySelectorAll('button'), (b) => b.getBoundingClientRect());
      if (boxes.length < 2) return [];
      const centers = boxes.map((b) => b.y + b.height / 2);
      return [Math.max(...centers) - Math.min(...centers)];
    }),
  );
  expect(offsets.length).toBeGreaterThan(0);
  expect(Math.max(...offsets)).toBeLessThanOrEqual(1);
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    return root.scrollWidth - root.clientWidth;
  });
  expect(overflow).toBeLessThanOrEqual(1);
});
