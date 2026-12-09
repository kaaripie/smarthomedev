import { test, expect } from '@playwright/test';
import { settledDrawer, expectDrawerBounds } from '../helpers/drawer.mjs';

for (const width of [768, 1280, 1440]) {
  test(`apartment uses registry content width below an active cabinet header at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/');
    await page.getByRole('tab', { name: /^Все \(/ }).click();
    await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill('301');
    const registry = page.getByRole('region', { name: 'Реестр квартир', exact: true });
    await expect(registry).toBeVisible();
    const before = await registry.boundingBox();
    const opener = page.getByRole('button', { name: 'Сведения', exact: true });
    await opener.click();
    const dialog = page.getByRole('region', { name: 'Квартира 301', exact: true });
    await settledDrawer(page);
    await expectDrawerBounds(dialog);
    await expect(dialog.getByRole('heading', { name: 'Квартира 301', exact: true })).toBeFocused();
    await expect(registry).toHaveCount(0);
    await expect(opener).toHaveCount(0);
    const nav = page.getByRole('navigation', { name: 'Разделы объекта' });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Квартиры' })).toBeEnabled();
    const drawer = await dialog.boundingBox();
    expect(Math.abs(drawer.width - before.width)).toBeLessThan(2);
    expect(Math.abs(drawer.x - before.x)).toBeLessThan(2);
    expect(drawer.y).toBeGreaterThanOrEqual((await nav.boundingBox()).y);
    expect(drawer.width).toBeLessThanOrEqual(width);
    expect(drawer.x).toBeGreaterThanOrEqual(-1);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(page.getByRole('textbox', { name: 'Поиск квартир', exact: true })).toHaveValue(
      '301',
    );
    await opener.click();
    await settledDrawer(page);
    await expectDrawerBounds(dialog);
    await dialog.getByRole('button', { name: 'Вернуться в реестр', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  });
}
