import { test, expect } from '@playwright/test';

// v8.12 apartments() при managerInvites(): у застройщика/менеджера «Статус комплекта» —
// только «Все / Собран / Сервис» (Р-130: доработки нет); «Собран» = упакован без открытого сервиса.
async function pick(page, selector, name) {
  await selector.getByRole('combobox').first().click();
  await page.getByRole('tree').getByText(name, { exact: true }).click();
}

test('developer and manager kit status filter matches the reference options and rows', async ({
  page,
}) => {
  await page.goto('/');
  const filters = page.getByRole('region', { name: 'Фильтры' });
  const table = page.getByRole('region', { name: 'Реестр квартир' }).getByRole('table');
  const tabs = page.getByRole('tablist', { name: 'Разделы квартир', exact: true });
  const tab = (label) => tabs.getByRole('tab', { name: new RegExp(`^${label} \\(`) });
  const numbers = async () =>
    (await table.locator('tbody tr').allInnerTexts()).map((text) => text.match(/\d{3}/)?.[0]);
  // Р-95 (18.12): администратору – реестр интегратора; внешний реестр – только у менеджера.
  for (const actor of ['Менеджер застройщика']) {
    await pick(page, page.locator('.role'), actor);
    // Вкладки застройщика (D29): по умолчанию «В работе»; матрицу фильтра смотрим на «Все».
    await tab('Все').click();
    await expect(tab('Все')).toHaveAttribute('aria-selected', 'true');
    await expect(filters.getByRole('combobox', { name: 'Исполнитель', exact: true })).toHaveCount(
      0,
    );
    await filters.getByRole('combobox').first().click();
    await expect(page.getByRole('tree').getByRole('treeitem')).toHaveText([
      'Все статусы комплекта',
      'Собран',
      'Сервис',
    ]);
    await page.getByRole('tree').getByText('Собран', { exact: true }).click();
    await expect.poll(numbers).toEqual(['302', '303', '401']);
    await pick(page, filters, 'Сервис');
    await expect.poll(numbers).toEqual(['501']);
    await pick(page, filters, 'Все статусы комплекта');
    await expect.poll(numbers).toEqual(['302', '303', '401', '501']);
    // Повторный выбор уже выбранного пункта не снимает фильтр (SDDS mode="radio").
    await pick(page, filters, 'Все статусы комплекта');
    await expect.poll(numbers).toEqual(['302', '303', '401', '501']);
    await pick(page, filters, 'Собран');
    await pick(page, filters, 'Собран');
    await expect.poll(numbers).toEqual(['302', '303', '401']);
    // Пустая выдача → явный «Все статусы комплекта» возвращает строки вкладки.
    await tab('У жителя').click();
    await pick(page, filters, 'Сервис');
    await expect.poll(numbers).toEqual([]);
    await expect(page.getByText('Квартиры не найдены. Измените фильтры.')).toBeVisible();
    await pick(page, filters, 'Все статусы комплекта');
    await expect.poll(numbers).toEqual(['401']);
    await tab('Все').click();
  }
  // Интегратор: прежний список статусов.
  await pick(page, page.locator('.role'), 'Администратор');
  await expect(filters.getByRole('combobox', { name: 'Исполнитель', exact: true })).toHaveCount(1);
  await filters.getByRole('combobox').first().click();
  await expect(page.getByRole('tree').getByText('Требует внимания', { exact: true })).toBeVisible();
});
