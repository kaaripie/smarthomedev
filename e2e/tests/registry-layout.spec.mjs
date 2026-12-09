import { test, expect } from '@playwright/test';
import { migrateRegistryState } from '../../frontend/src/api/registry-state.mjs';
import { initialRegistryState } from '../../frontend/src/demo/initial-state.mjs';
import { settledDrawer } from '../helpers/drawer.mjs';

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

async function expectGap(before, after) {
  const first = await before.boundingBox();
  const second = await after.boundingBox();
  expect(first).not.toBeNull();
  expect(second).not.toBeNull();
  expect(second.y - first.y - first.height).toBeGreaterThanOrEqual(11);
}

test('decision choices, reason, preview and cancel have separate spacing', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const state = initialRegistryState();
  const current = state.templates.find((item) => item.id === 't1');
  state.templates.push({ ...current, id: 't1-spacing-v3', version: 3 });
  await page.addInitScript((value) => {
    if (location.origin === 'http://127.0.0.1:4173') {
      localStorage.setItem('smarthome-sdds-registry-v1', JSON.stringify(value));
    }
  }, migrateRegistryState(state));
  await page.goto('/');
  await page.getByRole('tab', { name: /^Все \(/ }).click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill('201');
  await page.getByRole('button', { name: 'Открыть', exact: true }).click();
  const dialog = await settledDrawer(page);
  const decision = dialog.getByRole('region', { name: 'Решение по версии шаблона', exact: true });
  const button = (name) => decision.getByRole('button', { name, exact: true });
  const actions = decision.locator('.actions');
  const prepare = button('Проверить последствия решения');
  const cancel = button('Отменить решение');
  const key = 'smarthome-sdds-registry-v1';
  const before = await page.evaluate((name) => localStorage.getItem(name), key);
  await button('Оставить прежнюю').click();
  const reason = decision.locator('.decision-reason');
  await expectGap(actions, reason);
  await expectGap(reason, prepare);
  await expectGap(prepare, cancel);
  await button('Применить новую').click();
  await expect(reason).toHaveCount(0);
  await expectGap(actions, prepare);
  await prepare.click();
  const preview = decision.getByRole('region', {
    name: 'Подтверждение решения инженера',
    exact: true,
  });
  await expect(preview).toBeVisible();
  await expectGap(prepare, preview);
  await expectGap(preview, cancel);
  expect(await page.evaluate((name) => localStorage.getItem(name), key)).toBe(before);
});
