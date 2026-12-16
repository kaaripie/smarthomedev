import { test, expect } from '@playwright/test';
import { pickSelect } from '../helpers/select.mjs';

async function openWorks(page, width) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/');
  await page.locator('.role').getByRole('combobox').click();
  await page.getByRole('tree').getByText('РП интегратора', { exact: true }).click();
  await page.getByRole('link', { name: 'Работы', exact: true }).click();
  const archive = page.getByRole('region', { name: 'Архив работ' });
  await expect(archive.getByRole('table', { name: 'Реестр работ' })).toBeVisible();
  return archive;
}

for (const width of [1280, 1440]) {
  test(`Работы: компактная строка фильтров и один счётчик при ${width}px`, async ({ page }) => {
    const archive = await openWorks(page, width);
    const filters = archive.getByRole('region', { name: 'Фильтры работ' });
    await expect(archive.getByText('Дополнительные фильтры')).toHaveCount(0);
    // Подписи – в placeholder и значениях, внешних подписей над полями нет.
    await expect(filters.locator('label:visible').filter({ hasText: /\S/ })).toHaveCount(0);
    await expect(filters.getByRole('textbox', { name: 'Номер квартиры' })).toHaveAttribute(
      'placeholder',
      'Номер квартиры',
    );
    // Значение «Тип: все» – в поле выбора, подпись поля – его placeholder.
    for (const name of ['Тип', 'Статус', 'Инициатор']) {
      await expect(filters.getByRole('combobox', { name, exact: true })).toBeVisible();
      await expect(filters.locator(`input[placeholder="${name}"]`)).toHaveValue(name + ': все');
    }
    const range = filters.getByRole('group', { name: 'Дата перевода' });
    await expect(range.getByRole('textbox', { name: 'Дата перевода с' })).toHaveAttribute(
      'placeholder',
      'Перевод с',
    );
    await expect(range.getByRole('textbox', { name: 'Дата перевода по' })).toHaveAttribute(
      'placeholder',
      'Перевод по',
    );
    const layout = await archive.evaluate((el) => {
      const box = (node) => node.getBoundingClientRect();
      const grid = el.querySelector('.work-filter-grid');
      const tops = [...grid.children].map((child) => Math.round(box(child).top));
      return {
        rows: new Set(tops).size,
        fields: tops.length,
        overflow: grid.scrollWidth - grid.clientWidth,
        headerGap: Math.round(box(grid).top - box(el.querySelector('header')).bottom),
        tableGap: Math.round(box(el.querySelector('.table-wrap')).top - box(grid).bottom),
      };
    });
    expect(layout).toEqual({ rows: 1, fields: 5, overflow: 0, headerGap: 16, tableGap: 12 });
    // Один счётчик – под заголовком, как в реестре квартир.
    await expect(archive.locator('header').getByText(/^Работ: \d+$/)).toHaveText('Работ: 2');
    await expect(archive.getByText(/^Записей:/)).toHaveCount(0);
  });
}

test('Работы: диапазон дат перевода и «Инициатор» фильтруют записи', async ({ page }) => {
  const archive = await openWorks(page, 1440);
  const item = (id) => archive.getByRole('button', { name: new RegExp('^Раскрыть ' + id + ' ·') });
  await archive.getByRole('textbox', { name: 'Дата перевода с', exact: true }).fill('25.11.2026');
  await archive.getByRole('textbox', { name: 'Дата перевода по', exact: true }).fill('30.11.2026');
  await expect(page).toHaveURL(/from=2026-11-25/);
  await expect(page).toHaveURL(/to=2026-11-30/);
  await expect(item('SRV-103')).toBeVisible();
  await expect(item('SRV-101')).toHaveCount(0);
  await page.goBack();
  await page.goBack();
  await expect(item('SRV-101')).toBeVisible();
  // Р-131: сервис начинает только интегратор – в демо оба сервиса от РП интегратора.
  await pickSelect(archive, 'Инициатор', 'РП Демо');
  await expect(page).toHaveURL(/author=/);
  for (const id of ['SRV-101', 'SRV-103']) await expect(item(id)).toBeVisible();
  // Записи доработки RET-502-1 нет: доработка удалена (Р-130).
  await expect(item('RET-502-1')).toHaveCount(0);
});
