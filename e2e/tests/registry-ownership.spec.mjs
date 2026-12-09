import { test, expect } from '@playwright/test';

for (const width of [1440, 390])
  test('registry roles, ownership and selection at ' + width, async ({ page }) => {
    test.setTimeout(80000);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    const table = page.getByRole('region', { name: 'Реестр квартир' }).getByRole('table');
    const search = page.getByRole('textbox', { name: 'Поиск квартир' });
    const tab = (name) => page.getByRole('tab', { name: new RegExp('^' + name + ' \\(') });
    for (const [index, name] of [
      'Администратор',
      'Инженер',
      'РП застройщика',
      'Менеджер застройщика',
    ].entries()) {
      await page.locator('.role').getByRole('combobox').click();
      await page.getByRole('tree').getByText(name, { exact: true }).click();
      await tab('Все').click();
      const columns = table.getByRole('columnheader');
      await expect(columns.filter({ hasText: 'Квартира' })).toHaveCount(1);
      await expect(columns.filter({ hasText: 'Изменения' })).toHaveCount(0);
      await expect(
        columns.filter({ hasText: index < 2 ? 'Исполнитель' : 'Ответственный' }),
      ).toHaveCount(1);
      const pick = table.getByRole('columnheader').getByRole('checkbox');
      const visiblePick = table.locator('thead label[for]');
      await expect(pick).toHaveAccessibleName('Выбрать все показанные');
      if (index < 2) {
        for (const [id, fact] of [
          ['101', 'Не назначен'],
          ['402', 'Приостановлен'],
          ['502', 'Наладчик 2'],
          ['401', 'У жителя'],
        ])
          await expect(
            table.getByRole('row').filter({ has: page.getByText(id, { exact: true }) }),
          ).toContainText(fact);
        if (index === 1 && width === 1440)
          await page.screenshot({ path: 'test-results/registry-engineer.png' });
        await visiblePick.click();
        await search.fill('Этаж 1');
        await expect(table.getByRole('row').filter({ hasText: '101' })).toHaveAttribute(
          'aria-selected',
          'true',
        );
        await search.fill('');
        await expect(table.getByRole('row').filter({ hasText: '402' })).toHaveAttribute(
          'aria-selected',
          'false',
        );
      } else {
        await tab('Сервис').click();
        await expect(table.getByRole('row').filter({ hasText: '501' })).toContainText('SRV-103');
        await tab('У жителя').click();
        await visiblePick.click();
        await expect(page.getByRole('button', { name: 'Взять себе', exact: true })).toHaveCount(0);
        if (index === 3 && width === 390)
          await page.screenshot({ path: 'test-results/registry-manager-mobile.png' });
      }
      await search.fill('несуществующий номер');
      await expect(table.getByRole('columnheader').first()).toBeVisible();
      await expect(page.getByText('Квартиры не найдены. Измените фильтры.')).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
      await search.fill('');
    }
  });
