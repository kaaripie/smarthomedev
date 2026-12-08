import { test, expect } from '@playwright/test';
import { initialRegistryState } from '../../frontend/src/api/registry-state.mjs';

const KEY = 'smarthome-sdds-registry-v1';
const raw = (page) => page.evaluate((key) => localStorage.getItem(key), KEY);

async function open(page) {
  const state = initialRegistryState();
  state.revision = 4;
  state.rows[0].number = 'demo-edited';
  await page.addInitScript(
    ({ key, value }) => {
      if (location.origin === 'http://127.0.0.1:4173' && !sessionStorage.getItem('demo-seeded')) {
        localStorage.setItem(key, JSON.stringify(value));
        sessionStorage.setItem('demo-seeded', '1');
      }
    },
    { key: KEY, value: state },
  );
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Обновить данные', exact: true })).toBeEnabled();
}

async function resetButton(page) {
  await page.locator('.demo-menu > summary').click();
  return page.getByRole('button', { name: 'Сбросить демоданные', exact: true });
}

test('changing demo role is read-only and clears pending assignment', async ({ page }) => {
  await open(page);
  const before = await raw(page);
  const selected = page.getByRole('checkbox', { name: 'Выбрать квартиру 102', exact: true });
  await expect(selected).toBeVisible();
  await selected.click();
  await expect(selected).toBeChecked();
  await page.getByRole('button', { name: 'Назначить наладчика', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Подтверждение назначения', exact: true })).toBeVisible();
  const role = page.locator('.role').getByRole('combobox');
  await role.click();
  await page.getByRole('tree').getByText('Наладчик', { exact: true }).click();
  await expect(role).toHaveValue('Наладчик');
  await expect(page.getByRole('region', { name: 'Подтверждение назначения', exact: true })).toHaveCount(0);
  expect(await raw(page)).toBe(before);
});

test('cancelled demo reset preserves stored data', async ({ page }) => {
  await open(page);
  const before = await raw(page);
  const button = await resetButton(page);
  page.once('dialog', (dialog) => dialog.dismiss());
  await button.click();
  expect(await raw(page)).toBe(before);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Обновить данные', exact: true })).toBeEnabled();
  expect(await raw(page)).toBe(before);
});

test('confirmed demo reset uses the registry API and survives reload', async ({ page }) => {
  await open(page);
  const before = JSON.parse(await raw(page));
  const button = await resetButton(page);
  page.once('dialog', (dialog) => dialog.accept());
  await button.click();
  await expect(page.getByRole('status').filter({ hasText: 'Демоданные сброшены' })).toBeVisible();
  const after = await raw(page);
  const state = JSON.parse(after);
  const initial = initialRegistryState();
  expect(state.revision).toBe(before.revision + 1);
  expect(state.rows).toEqual(initial.rows);
  expect(state.templates).toEqual(initial.templates);
  expect(state.schema).toBe(initial.schema);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Обновить данные', exact: true })).toBeEnabled();
  expect(await raw(page)).toBe(after);
});
