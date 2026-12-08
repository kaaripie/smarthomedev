import { test, expect } from '@playwright/test';

for (const width of [768, 1280, 1440]) {
  test(`registry tabs support keyboard navigation at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/');
    const tabs = page.getByRole('tablist', { name: 'Разделы квартир', exact: true });
    const work = tabs.getByRole('tab', { name: /^В работе \(/ });
    const all = tabs.getByRole('tab', { name: /^Все \(/ });
    const archive = tabs.getByRole('tab', { name: /^Архив \(/ });
    const service = tabs.getByRole('tab', { name: /^Сервис и доработки \(/ });
    await expect(work).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.getByRole('tab')).toHaveCount(5);
    const before = await page.evaluate(() => localStorage.getItem('smarthome-sdds-registry-v1'));
    await all.click();
    await expect(all).toBeFocused();
    await expect(all).toHaveAttribute('aria-selected', 'true');
    const name = await all.getAttribute('aria-label');
    const count = Number(name.match(/\((\d+)\)$/)[1]);
    const registry = page.getByRole('region', { name: 'Реестр квартир', exact: true });
    await expect(registry.getByRole('button', { name: 'Сведения', exact: true })).toHaveCount(count);
    await expect(page.getByRole('tabpanel', { name, exact: true })).toBeVisible();
    const path = info.outputPath(`all-tabs-${width}.png`);
    await page.screenshot({ path, fullPage: true });
    await info.attach(`all-tabs-${width}`, { path, contentType: 'image/png' });
    await page.keyboard.press('End');
    await expect(archive).toBeFocused();
    await expect(archive).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowLeft');
    await expect(service).toBeFocused();
    await expect(service).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(archive).toBeFocused();
    await expect(archive).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Home');
    await expect(work).toBeFocused();
    await expect(work).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(all).toBeFocused();
    await expect(all).toHaveAttribute('aria-selected', 'true');
    const search = page.getByRole('textbox', { name: 'Поиск квартир', exact: true });
    await search.fill('301');
    await expect(registry.getByRole('button', { name: 'Сведения', exact: true })).toHaveCount(1);
    await expect(all).toHaveAttribute('aria-label', name);
    expect(await page.evaluate(() => (
      document.documentElement.scrollWidth - document.documentElement.clientWidth
    ))).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => localStorage.getItem('smarthome-sdds-registry-v1'))).toBe(before);
  });
}
