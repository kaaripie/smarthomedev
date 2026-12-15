import { test, expect } from '@playwright/test';

for (const width of [375, 768, 1440]) {
  test(`Работы: Table M, Body S и подсветка строки при ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/');
    await page.locator('.role').getByRole('combobox').click();
    await page.getByRole('tree').getByText('РП застройщика', { exact: true }).click();
    await page.getByRole('link', { name: 'Работы', exact: true }).click();
    const archive = page.getByRole('region', { name: 'Архив работ' });
    await expect(
      archive.getByRole('heading', { name: 'Работы', level: 1, exact: true }),
    ).toBeVisible();
    const subtitle = archive.locator('header').getByText(/^Работ: \d+$/);
    await expect(subtitle).toBeVisible();
    const total = await subtitle.innerText();
    const options = { name: /^Раскрыть SRV-101 ·/ };
    const button = archive.getByRole('button', options);
    const row = archive.getByRole('row').filter({ has: page.getByRole('button', options) });
    const cells = row.getByRole('cell');
    const cell = cells.nth(1);
    await expect(button).toBeVisible();
    const token = (property, name) =>
      cell.evaluate(
        (el, [prop, variable]) => {
          if (!getComputedStyle(el).getPropertyValue(variable).trim()) throw Error(variable);
          const probe = document.createElement('span');
          probe.style.setProperty(prop, `var(${variable})`);
          el.append(probe);
          const value = getComputedStyle(probe).getPropertyValue(prop);
          probe.remove();
          return value;
        },
        [property, name],
      );
    const label = button.getByText(await button.innerText(), { exact: true }).first();
    const text = (await label.count()) ? label : button;
    for (const prop of ['font-size', 'line-height']) {
      const body = await token(prop, `--plasma-typo-body-s-${prop}`);
      await expect(cell).toHaveCSS(prop, body);
      await expect(text).toHaveCSS(prop, body);
      await expect(row.locator('.work-secondary').first()).toHaveCSS(
        prop,
        await token(prop, `--plasma-typo-body-xs-${prop}`),
      );
    }
    await expect.poll(async () => Math.round((await button.boundingBox()).height)).toBe(24);
    await expect.poll(async () => (await row.boundingBox()).height).toBeGreaterThanOrEqual(44);
    for (const [side, value] of Object.entries({ top: 4, bottom: 4, left: 14, right: 14 })) {
      await expect(cell).toHaveCSS(`padding-${side}`, `${value}px`);
    }
    const shade = await token('background-color', '--surface-transparent-secondary');
    await page.mouse.move(0, 0);
    const colors = () =>
      cells.evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor));
    const initial = await colors();
    expect(initial).not.toContain(shade);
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
    await archive.getByRole('textbox', { name: 'Номер квартиры', exact: true }).fill('000000');
    await expect(archive.getByText('Нет записей по выбранным условиям')).toBeVisible();
    await expect(subtitle).toHaveText(total);
    await expect(
      archive.getByRole('button', { name: 'Обновить данные', exact: true }),
    ).toBeVisible();
  });
}
