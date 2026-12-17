import { test, expect } from '@playwright/test';

for (const width of [768, 1280, 1440]) {
  test(`table columns fill the registry at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/');
    const registry = page.getByRole('region', { name: 'Реестр квартир', exact: true });
    await expect(registry.getByRole('table')).toBeVisible();
    const sizes = await registry.evaluate((section) => {
      const table = section.querySelector('table');
      const headers = Array.from(table.querySelectorAll('thead th'));
      const cells = Array.from(table.querySelectorAll('tbody tr:first-child td'));
      return {
        available: section.clientWidth,
        table: table.getBoundingClientRect().width,
        headers: headers.reduce((sum, cell) => sum + cell.getBoundingClientRect().width, 0),
        cells: cells.reduce((sum, cell) => sum + cell.getBoundingClientRect().width, 0),
      };
    });
    expect(sizes.table).toBeGreaterThanOrEqual(sizes.available - 2);
    expect(Math.abs(sizes.headers - sizes.table)).toBeLessThanOrEqual(2);
    expect(Math.abs(sizes.cells - sizes.table)).toBeLessThanOrEqual(2);
    if (width >= 1280) {
      expect(Math.abs(sizes.table - sizes.available)).toBeLessThanOrEqual(2);
    } else {
      expect(sizes.table).toBeGreaterThan(sizes.available);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
  });
}
