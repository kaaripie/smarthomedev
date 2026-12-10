import { test, expect } from '@playwright/test';

for (const width of [375, 768, 1440]) {
  test(`Работы: плотность, номер квартиры и подсветка строки при ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/');
    await page.locator('.role').getByRole('combobox').click();
    await page.getByRole('tree').getByText('РП застройщика', { exact: true }).click();
    await page.getByRole('link', { name: 'Работы', exact: true }).click();
    const archive = page.getByRole('region', { name: 'Архив работ' });
    const button = archive.getByRole('button', { name: /^Раскрыть SRV-101 ·/ });
    const row = archive.getByRole('row').filter({ has: page.getByRole('button', { name: /^Раскрыть SRV-101 ·/ }) });
    const cells = row.getByRole('cell');
    await expect(button).toBeVisible();
    const token = async (property, name) =>
      button.evaluate((el, [prop, variable]) => {
        const probe = document.createElement('span');
        probe.style.setProperty(prop, `var(${variable})`);
        el.append(probe);
        const value = getComputedStyle(probe).getPropertyValue(prop);
        probe.remove();
        return value;
      }, [property, name]);
    const label = button.getByText(await button.innerText(), { exact: true }).first();
    const text = (await label.count()) ? label : button;
    await expect(text).toHaveCSS('font-size', await token('font-size', '--plasma-typo-body-m-font-size'));
    await expect(text).toHaveCSS('line-height', await token('line-height', '--plasma-typo-body-m-line-height'));
    await expect.poll(async () => Math.round((await button.boundingBox()).height)).toBe(24);
    const cell = cells.nth(1);
    for (const [side, value] of Object.entries({ top: 4, bottom: 4, left: 14, right: 14 })) {
      await expect(cell).toHaveCSS(`padding-${side}`, `${value}px`);
    }
    const shade = await token('background-color', '--surface-transparent-secondary');
    await page.mouse.move(0, 0);
    const initial = await cells.evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor));
    expect(initial).not.toContain(shade);
    const colors = () => cells.evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor));
    const active = initial.map(() => shade);
    await cell.hover();
    await expect.poll(colors).toEqual(active);
    await page.mouse.move(0, 0);
    await expect.poll(colors).toEqual(initial);
    await button.focus();
    await expect.poll(colors).toEqual(active);
    await button.press('Enter');
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(archive.getByRole('region', { name: 'Подробности SRV-101' })).toBeVisible();
    await button.press('Enter');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
  });
}
