import { test, expect } from '@playwright/test';
import { settledDrawer, expectDrawerBounds } from '../helpers/drawer.mjs';

for (const width of [768, 1280, 1440]) {
  test(`registry keeps its width with apartment drawer at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/');
    await page.getByRole('tab', { name: /^Все \(/ }).click();
    await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill('301');
    const registry = page.getByRole('region', { name: 'Реестр квартир', exact: true });
    await expect(registry).toBeVisible();
    const before = await registry.boundingBox();
    const opener = page.getByRole('button', { name: 'Сведения', exact: true });
    await opener.click();
    const dialog = page.getByRole('dialog', { name: 'Квартира 301', exact: true });
    await settledDrawer(page);
    await expectDrawerBounds(dialog);
    await expect(dialog.getByRole('heading', { name: 'Квартира 301', exact: true })).toBeFocused();
    const after = await registry.boundingBox();
    expect(Math.abs(after.width - before.width)).toBeLessThan(1);
    expect(Math.abs(after.x - before.x)).toBeLessThan(1);
    const drawer = await dialog.boundingBox();
    expect(drawer.width).toBeLessThanOrEqual(width);
    expect(drawer.x).toBeGreaterThanOrEqual(-1);
    const overflow = await page.evaluate(() => (
      document.documentElement.scrollWidth - document.documentElement.clientWidth
    ));
    expect(overflow).toBeLessThanOrEqual(1);
    const path = info.outputPath(`registry-drawer-${width}.png`);
    await page.screenshot({ path, fullPage: true });
    await info.attach(`registry-drawer-${width}`, { path, contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(page.getByRole('textbox', { name: 'Поиск квартир', exact: true })).toHaveValue('301');
    await opener.click();
    await settledDrawer(page);
    await expectDrawerBounds(dialog);
    await dialog.getByRole('button', { name: 'Закрыть сведения', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  });
}
