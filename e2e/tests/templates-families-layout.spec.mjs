import { test, expect } from '@playwright/test';

for (const width of [1440, 390])
  test('family cards and their version actions at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/objects/o1/templates');
    const family = page.getByRole('region', { name: 'Шаблон Однокомнатная', exact: true });
    const find = (name) => family.getByRole('button', { name, exact: true });
    await find('Новая версия').click();
    await expect(page).toHaveURL(/#\/objects\/o1\/templates\/.+/);
    await page
      .getByRole('navigation', { name: 'Разделы объекта' })
      .getByRole('link', { name: 'Шаблоны', exact: true })
      .click();
    const table = family.getByRole('table');
    const toolbar = page.getByRole('group', { name: 'Действия с шаблонами' });
    const refresh = toolbar.getByRole('button', { name: 'Обновить данные' });
    await expect(page.getByRole('button', { name: 'Обновить данные' })).toHaveCount(1);
    const controls = await Promise.all(
      [
        refresh,
        toolbar.getByRole('button', { name: 'Импорт файлов' }),
        toolbar.getByRole('button', { name: '＋ Создать' }),
      ].map((c) => c.boundingBox()),
    );
    expect(controls.every((c) => c && Math.abs(c.y - controls[0].y) < 2)).toBe(true);
    expect(controls[0].x + controls[0].width).toBeLessThanOrEqual(controls[1].x);
    await refresh.click();
    await expect(table.getByRole('columnheader')).toHaveText([
      'Версия',
      'Статус',
      'Последнее изменение',
      'Квартиры',
      'Устройства',
      'Действия',
    ]);
    const second = page
      .getByRole('region', { name: 'Шаблон Двухкомнатная', exact: true })
      .getByRole('table');
    const columnGeometry = (t) =>
      t.getByRole('columnheader').evaluateAll((headers) =>
        headers.map((header) => {
          const { x, width } = header.getBoundingClientRect();
          return [x, width];
        }),
      );
    await expect(second.getByRole('columnheader')).toHaveCount(6);
    expect(await columnGeometry(table)).toEqual(await columnGeometry(second));
    const rows = table.locator('tbody tr');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText('Черновик');
    const remove = rows.first().getByRole('button', { name: 'Удалить', exact: true });
    // Деструктивные действия – DangerButton: заливка вторичной кнопки, как и в подтверждении.
    for (const action of [remove, find('Удалить шаблон')]) {
      await expect(action).not.toHaveCSS('background-color', /transparent|, 0\)$/);
    }
    await expect(rows.last()).toContainText('Опубликована');
    const count = table.getByRole('button', { name: 'Квартиры с версией v2: 5' });
    await expect(count).toHaveAttribute('aria-haspopup', 'dialog');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    if (width === 1440) {
      const geometry = await family.evaluate((el) => {
        const actions = el
          .querySelector('.templates-family-header .templates-actions')
          .getBoundingClientRect();
        const tableBounds = el.querySelector('.templates-table').getBoundingClientRect();
        const title = el.querySelector('.templates-family-header h2').getBoundingClientRect();
        const cell = el.querySelector('tbody tr:last-child td:last-child'),
          last = cell.querySelector('button:last-child');
        return [
          tableBounds.right - actions.right,
          cell.getBoundingClientRect().right - last.getBoundingClientRect().right,
          title.left - tableBounds.left,
        ];
      });
      expect(Math.abs(geometry[0])).toBeLessThan(3);
      expect(geometry[1]).toBeLessThan(24);
      expect(Math.abs(geometry[2])).toBeLessThan(3);
      const rowSize = await remove.boundingBox(),
        familySize = await find('Переименовать').boundingBox();
      expect(rowSize.height).toBeLessThan(familySize.height);
      expect(rowSize.height).toBeLessThanOrEqual(26);
    }
    await page.screenshot({ path: 'test-results/templates-families-' + width + '.png' });
    await remove.click();
    const confirmation = page.getByRole('dialog', { name: 'Удалить версию' });
    await expect(confirmation.getByRole('button', { name: 'Удалить', exact: true })).not.toHaveCSS(
      'background-color',
      /transparent|, 0\)$/,
    );
    await confirmation.getByRole('button', { name: 'Закрыть' }).click();
    await count.click();
    await expect(page.getByRole('dialog')).toContainText('Применён к квартирам: 5');
  });
