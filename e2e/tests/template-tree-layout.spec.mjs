import { test, expect } from '@playwright/test';

for (const width of [375, 768, 1024, 1440]) {
  for (const draft of [false, true]) {
    test(`Дерево шаблона: ${draft ? 'черновик' : 'просмотр'}, ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto('/#/objects/o1/templates/t1');
      await expect(page.getByText('Только чтение')).toBeVisible();
      if (draft) {
        await page.getByRole('button', { name: 'Новая версия шаблона', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Сохранить черновик' })).toBeVisible();
      }
      const tree = page.getByRole('complementary', { name: 'Структура квартиры' });
      const room = tree
        .locator('.structure-room')
        .filter({ has: page.locator('.structure-item') })
        .first();
      const toggle = room.getByRole('tab');
      const settings = room.locator('.structure-room-settings');
      const line = room.locator('.structure-line').first();
      await expect(line).toBeVisible();
      await expect(line).toHaveCSS('column-gap', '4px');
      await expect(room.locator('ul')).toHaveCSS('padding-inline-start', '8px');
      // «Только чтение»: шестерёнок комнат нет, как и остальных действий редактора.
      if (!draft) await expect(tree.locator('.structure-room-settings')).toHaveCount(0);
      else {
        await expect(settings.locator('svg')).toHaveCount(1);
        await expect(settings).toHaveText('');
        await expect(settings).toHaveAccessibleName(/^Настроить комнату «/);
      }
      await expect(tree.locator('button button')).toHaveCount(0);
      const deviceBoxes = await room.locator('li > .structure-item').evaluateAll((nodes) =>
        nodes.map((node) => {
          const box = node.getBoundingClientRect();
          const code = node
            .querySelector('.structure-line')
            .firstElementChild.getBoundingClientRect();
          const text = node.querySelector('.structure-text').getBoundingClientRect();
          return { left: box.left, right: box.right, gap: text.left - code.right };
        }),
      );
      const bounds = await room.boundingBox();
      expect(deviceBoxes.length).toBeGreaterThan(0);
      for (const box of deviceBoxes) {
        expect(box.left).toBeCloseTo(deviceBoxes[0].left, 0);
        expect(box.right).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
        expect(box.gap).toBeCloseTo(4, 0);
      }
      const before = await page.evaluate(() => JSON.stringify(localStorage));
      if (draft) {
        for (const key of ['Enter', 'Space']) {
          await settings.focus();
          await settings.press(key);
          await expect(page.getByRole('dialog')).toBeVisible();
          await expect(toggle).toHaveAttribute('aria-expanded', 'true');
          await page
            .getByRole('dialog')
            .getByRole('button', { name: 'Закрыть', exact: true })
            .click();
        }
      }
      await toggle.click({ position: { x: 2, y: 2 } });
      await expect(room).toHaveCount(1);
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(line).not.toBeVisible();
      if (draft) {
        await settings.focus();
        await settings.press('Enter');
        await expect(page.getByRole('dialog')).toBeVisible();
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await page
          .getByRole('dialog')
          .getByRole('button', { name: 'Закрыть', exact: true })
          .click();
        await expect(line).not.toBeVisible();
      }
      await toggle.focus();
      await toggle.press('Enter');
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(line).toBeVisible();
      expect(await page.evaluate(() => JSON.stringify(localStorage))).toBe(before);
      const device = room.locator('li > .structure-item').last();
      await device.click();
      await expect(device).toHaveAttribute('aria-current', 'true');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width + 1,
      );
    });
  }
}
