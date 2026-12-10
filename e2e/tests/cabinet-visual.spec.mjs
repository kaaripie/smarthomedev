import { expect, test } from '@playwright/test';

// Measure the rendered foreground against the actual stack of CSS backgrounds.
// The exercised SDDS components use flat sRGB fills; this is not a general accessibility audit.
function contrastOnSurface(node) {
  const rgba = (css) => css.match(/[\d.]+/g).map(Number);
  const over = (fg, bg) =>
    fg.slice(0, 3).map((v, i) => v * (fg[3] ?? 1) + bg[i] * (1 - (fg[3] ?? 1)));
  const luminance = (rgb) =>
    rgb
      .map((v) => v / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const layers = [];
  for (let parent = node; parent; parent = parent.parentElement) {
    layers.push(rgba(getComputedStyle(parent).backgroundColor));
  }
  const bg = layers.reverse().reduce((result, layer) => over(layer, result), [255, 255, 255]);
  const fg = over(rgba(getComputedStyle(node).color), bg);
  const [low, high] = [luminance(bg), luminance(fg)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

for (const width of [375, 768, 1440]) {
  test(`object form and keyboard navigation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Разделы объекта' });
    const info = nav.getByRole('link', { name: 'Об объекте', exact: true });
    await info.focus();
    await info.press('Enter');
    await expect(page.getByRole('heading', { name: 'Объект 1', exact: true })).toBeVisible();
    await expect(info).toBeFocused();
    await expect(info).toHaveAttribute('aria-current', 'page');
    const form = page.locator('.uo-object-card .uo-fields');
    for (const name of ['Интегратор (юрлицо)', 'Уникальный идентификатор объекта']) {
      const field = form.getByRole('textbox', { name, exact: true });
      await expect(field).toBeDisabled();
      await expect(field).toHaveValue(/\S/);
    }
    await expect(page.getByText('Многоквартирный объект', { exact: true })).toHaveCount(0);
    await expect(page.locator('.cab-crumb')).toHaveCount(0);
    for (const text of [info, form.locator('.uo-field-label').first()]) {
      expect(await text.evaluate(contrastOnSurface)).toBeGreaterThanOrEqual(4.5);
    }
    const coordinates = await form.locator(':scope > label').evaluateAll((fields) =>
      fields.map((field) => {
        const { x, y, width: w } = field.getBoundingClientRect();
        return { x: Math.round(x), y: Math.round(y), right: Math.round(x + w) };
      }),
    );
    expect(coordinates).toHaveLength(5);
    expect(new Set(coordinates.map((v) => v.x)).size).toBe(width === 375 ? 1 : 2);
    expect(coordinates.every(({ x, right }) => x >= 0 && right <= width)).toBe(true);
    await page.evaluate(() => document.fonts.ready);
    if (width === 1440) await page.setViewportSize({ width: 375, height: 900 });
    await expect
      .poll(() =>
        info.evaluate((link) => {
          const bounds = link.getBoundingClientRect();
          const container = link.parentElement.getBoundingClientRect();
          return bounds.left >= container.left - 1 && bounds.right <= container.right + 1;
        }),
      )
      .toBe(true);
    if (width === 1440) await page.setViewportSize({ width, height: 900 });
    await expect(info).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(info).not.toBeFocused();
    expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);

    // Direct navigation has no keyboard opener. Never fabricate a selected link for a denial.
    await page.locator('.role').getByRole('combobox').click();
    await page.getByRole('tree').getByText('Наладчик', { exact: true }).click();
    await expect(page.locator('.role').getByRole('combobox')).toHaveValue('Наладчик');
    await page.goto('/#/objects/o1/users');
    await expect(page.getByRole('heading', { name: 'Раздел недоступен' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Пользователи' })).toHaveCount(0);
    await expect(nav.locator('[aria-current]')).toHaveCount(0);
    await expect(page.getByRole('table')).toHaveCount(0);
    const registry = nav.getByRole('link', { name: 'Квартиры', exact: true });
    await registry.focus();
    await registry.press('Enter');
    await expect(page.getByRole('region', { name: 'Реестр квартир' })).toBeVisible();
    await expect(page.locator('.page-toolbar').filter({ hasText: /\/ Квартиры/ })).toHaveCount(0);
    await expect(registry).toBeFocused();
    await expect(registry).toHaveAttribute('aria-current', 'page');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}
