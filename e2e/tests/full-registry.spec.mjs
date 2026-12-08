import { test, expect } from '@playwright/test';
import { settledDrawer, expectDrawerBounds } from '../helpers/drawer.mjs';

for (const width of [768, 1280, 1440]) {
  test(`unfiltered registry and drawer at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/');
    const search = page.getByRole('textbox', { name: 'Поиск квартир', exact: true });
    await expect(search).toHaveValue('');
    const registry = page.getByRole('region', { name: 'Реестр квартир', exact: true });
    const openers = registry.getByRole('button', { name: 'Сведения', exact: true });
    await expect(openers.first()).toBeVisible();
    expect(await openers.count()).toBeGreaterThan(1);
    const before = await registry.boundingBox();
    const capture = async (state) => {
      const path = info.outputPath(`full-registry-${width}-${state}.png`);
      await page.screenshot({ path, fullPage: true });
      await info.attach(`full-registry-${width}-${state}`, { path, contentType: 'image/png' });
    };
    await capture('closed');
    await openers.first().click();
    const dialog = await settledDrawer(page);
    await expectDrawerBounds(dialog);
    await expect(dialog).toHaveAttribute('aria-modal', 'false');
    await expect(dialog.getByRole('heading', { level: 2 })).toBeFocused();
    const after = await registry.boundingBox();
    expect(Math.abs(after.width - before.width)).toBeLessThan(1);
    expect(Math.abs(after.x - before.x)).toBeLessThan(1);
    expect(await page.evaluate(() => (
      document.documentElement.scrollWidth - document.documentElement.clientWidth
    ))).toBeLessThanOrEqual(1);
    await expect(search).toHaveValue('');
    await capture('open');
    await dialog.getByRole('button', { name: 'Закрыть сведения', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(openers.first()).toBeFocused();
    await expect(search).toHaveValue('');
  });
}
