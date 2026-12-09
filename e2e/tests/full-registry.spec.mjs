import { test, expect } from '@playwright/test';
import { settledDrawer } from '../helpers/drawer.mjs';

for (const width of [768, 1280, 1440]) {
  test(`unfiltered registry and apartment inside the same shell at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/');
    const search = page.getByRole('textbox', { name: 'Поиск квартир', exact: true });
    await expect(search).toHaveValue('');
    const registry = page.getByRole('region', { name: 'Реестр квартир', exact: true });
    const openers = registry.getByRole('button', { name: 'Сведения', exact: true });
    await expect(openers.first()).toBeVisible();
    expect(await openers.count()).toBeGreaterThan(1);
    const before = await registry.boundingBox();
    await openers.first().click();
    const dialog = await settledDrawer(page);
    await expect(dialog).not.toHaveAttribute('aria-modal', 'true');
    await expect(dialog.locator('#apartment-heading')).toBeFocused();
    await expect(registry).toHaveCount(0);
    const header = page.getByRole('banner', { name: 'Шапка кабинета' });
    const nav = page.getByRole('navigation', { name: 'Разделы объекта' });
    await expect(header).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Квартиры', exact: true })).toBeEnabled();
    const bounds = await dialog.boundingBox();
    expect(bounds.x).toBeCloseTo(before.x, 0);
    expect(bounds.width).toBeCloseTo(before.width, 0);
    expect(bounds.y).toBeGreaterThanOrEqual((await nav.boundingBox()).y);
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await dialog.getByRole('button', { name: 'Вернуться в реестр', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(openers.first()).toBeFocused();
    await expect(search).toHaveValue('');
    const after = await registry.boundingBox();
    expect(after.width).toBeCloseTo(before.width, 0);
    expect(after.x).toBeCloseTo(before.x, 0);
  });
}
