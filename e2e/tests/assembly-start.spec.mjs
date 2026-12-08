import { test, expect } from '@playwright/test';
import { initialRegistryState } from '../../frontend/src/api/registry-state.mjs';
import { settledDrawer } from '../helpers/drawer.mjs';

const KEY = 'smarthome-sdds-registry-v1';

test('preparation gates start, cancels without writes and persists a confirmed start', async ({ page }) => {
  const state = initialRegistryState();
  state.rows.find((row) => row.id === 'a3').paused = true;
  state.rows.find((row) => row.id === 'a2').snapshot.positions = [
    { code: 'H1', type: 'head-hub', model: 'hub' },
    { code: 'S1', type: 'S', model: 'SBDV-00200-white' },
  ];
  await page.addInitScript(({ key, state }) => {
    if (location.origin === 'http://127.0.0.1:4173' && !sessionStorage.getItem('assembly-seeded')) {
      localStorage.setItem(key, JSON.stringify(state));
      sessionStorage.setItem('assembly-seeded', '1');
    }
  }, { key: KEY, state });
  await page.goto('/');
  const role = page.locator('.role').getByRole('combobox');
  await role.click();
  await page.getByRole('tree').getByText('Наладчик', { exact: true }).click();
  await expect(role).toHaveValue('Наладчик');
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill('102');
  await page.getByRole('button', { name: 'Сведения', exact: true }).click();
  const dialog = await settledDrawer(page);
  const preparation = dialog.getByRole('region', { name: 'Подготовка к сборке', exact: true });
  const start = preparation.getByRole('button', { name: 'Начать работу', exact: true });
  const preview = preparation.getByRole('region', { name: 'Подтверждение начала сборки', exact: true });
  const devices = preparation.getByRole('checkbox', { name: 'Весь состав приборов подготовлен' });
  const before = await page.evaluate((key) => localStorage.getItem(key), KEY);
  await expect(preparation).toContainText('Физических приборов: 2');
  await expect(start).toBeDisabled();
  await expect(preparation.getByRole('checkbox', { name: 'Рабочий стенд подготовлен' })).toBeDisabled();
  await devices.check();
  for (const checkbox of await preparation.getByRole('checkbox').all()) await checkbox.check();
  await start.click();
  await expect(preview).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe(before);
  await devices.uncheck();
  await expect(preview).toHaveCount(0);
  await expect(start).toBeDisabled();
  await devices.check();
  for (const checkbox of await preparation.getByRole('checkbox').all()) await checkbox.check();
  await start.click();
  await preparation.getByRole('button', { name: 'Отменить начало сборки', exact: true }).click();
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe(before);
  await start.click();
  await preparation.getByRole('button', { name: 'Подтвердить начало сборки', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Сборка начата.' })).toBeVisible();
  await expect(dialog.getByRole('region', { name: 'Фактический комплект', exact: true })).toContainText('В работе');
  const after = await page.evaluate((key) => localStorage.getItem(key), KEY);
  const row = JSON.parse(after).rows.find((item) => item.id === 'a2');
  expect(row.started).toBe(true);
  expect(row.assemblyStart.actorId).toBe('w1');
  expect(row.version).toBe(2);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Обновить данные', exact: true })).toBeEnabled();
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe(after);
});
