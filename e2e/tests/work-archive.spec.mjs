import { test, expect } from '@playwright/test';
import { pickSelect } from '../helpers/select.mjs';
import { readFile } from 'node:fs/promises';
import { readXlsxZip } from '../../frontend/src/registry/xlsx-read.ts';

test('Архив работ: фильтр по статусу, выгрузка и переход в архив квартиры', async ({ page }) => {
  await page.goto('/');
  await page.locator('.role').getByRole('combobox').click();
  await page.getByRole('tree').getByText('Администратор', { exact: true }).click();
  await page.getByRole('link', { name: 'Работы', exact: true }).click();
  const modal = page.getByRole('region', { name: 'Архив работ' });
  const item = (id) => modal.getByRole('button', { name: new RegExp('Раскрыть ' + id) });
  await expect(item('SRV-101')).toBeVisible();
  await expect(item('SRV-103')).toBeVisible();
  const date = modal.getByRole('textbox', { name: 'Дата перевода с', exact: true });
  await date.fill('20.11.2026');
  await expect(page).toHaveURL(/from=2026-11-20/);
  await expect(item('SRV-101')).toHaveCount(0);
  await page.goBack();
  await expect(date).toHaveValue('');
  await expect(item('SRV-101')).toBeVisible();
  // Р-110 (18.12): администратору видны все типы работ – фильтр «Тип» доступен.
  await expect(modal.getByRole('combobox', { name: 'Тип', exact: true })).toBeEnabled();
  await pickSelect(modal, 'Статус', 'Приостановлен');
  await expect(item('SRV-101')).toHaveCount(0);
  await item('SRV-103').click();
  await expect(modal.getByRole('region', { name: 'Подробности SRV-103' })).toContainText(
    'Приостановлен',
  );
  await expect(page).toHaveURL(/status=/);
  const download = page.waitForEvent('download');
  await modal.getByRole('button', { name: 'Скачать XLSX' }).click();
  const book = await readXlsxZip(await readFile(await (await download).path()));
  const sheet = book.get('xl/worksheets/sheet1.xml');
  expect(sheet).toContain('SRV-103');
  expect(sheet).not.toContain('SRV-101');
  await page.goBack();
  await expect(item('SRV-101')).toBeVisible();
  await page.getByRole('link', { name: 'Квартиры', exact: true }).click();
  await page.getByRole('tab', { name: /^Сервис/ }).click();
  const row = page
    .getByRole('row')
    .filter({ hasText: '501' })
    .filter({ has: page.getByRole('button', { name: /Открыть|Сведения/ }) })
    .first();
  await row.getByRole('button', { name: /Открыть|Сведения/ }).click();
  await page.getByRole('link', { name: /^Работы: \d+$/ }).click();
  await expect(page).toHaveURL(/works\?apartment=/);
  await expect(item('SRV-103')).toBeVisible();
  await expect(item('SRV-101')).toHaveCount(0);
});
