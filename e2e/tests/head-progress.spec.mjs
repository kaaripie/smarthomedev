import { test, expect } from '@playwright/test';
import { initialRegistryState } from '../../frontend/src/demo/initial-state.mjs';
import { settledDrawer } from '../helpers/drawer.mjs';

const KEY = 'smarthome-sdds-registry-v1';

for (const status of ['confirmed', 'unknown']) {
  test(`Hn progress uses ${status} bindings without completing the stage`, async ({ page }) => {
    const state = initialRegistryState();
    const row = state.rows.find((item) => item.id === 'a3');
    row.phase = 'heads';
    row.snapshot.positions = [{ code: 'H1', type: 'head-speaker', model: 'speaker' }];
    row.bound = { H1: 'head-201' };
    row.headBindings = {
      H1: { status, deviceId: 'head-201', sn: 'SN-201', model: 'speaker' },
    };
    await page.addInitScript(
      ({ key, value }) => {
        if (location.origin === 'http://127.0.0.1:4173') {
          localStorage.setItem(key, JSON.stringify(value));
        }
      },
      { key: KEY, value: state },
    );
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Обновить данные', exact: true })).toBeEnabled();
    await page.locator('.role').getByRole('combobox').click();
    await page.getByRole('tree').getByText('Наладчик', { exact: true }).click();
    await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill('201');
    await page.getByRole('button', { name: 'Сведения', exact: true }).click();
    const dialog = await settledDrawer(page);
    const head = dialog.getByRole('region', { name: 'Головная позиция H1' });
    await expect(dialog.getByText('Прогресс головных устройств', { exact: true })).toHaveCount(0);
    const before = await page.evaluate((key) => localStorage.getItem(key), KEY);
    await expect(head.locator('.device-card-head')).toContainText(
      status === 'confirmed' ? 'Назначен' : 'Не назначен',
    );
    await expect(head.getByRole('checkbox', { name: 'Совпадают' })).not.toBeChecked();
    await expect(head.getByRole('checkbox', { name: 'Наклеена на слот' })).not.toBeChecked();
    expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe(before);
    if (status === 'confirmed') {
      const head = dialog.getByRole('region', { name: 'Головная позиция H1', exact: true });
      await head.getByRole('checkbox', { name: 'Совпадают', exact: true }).press('Space');
      await dialog.getByRole('button', { name: 'Подтвердить действие', exact: true }).click();
      await expect(head.getByRole('checkbox', { name: 'Совпадают' })).toBeChecked();
      await expect(head.getByRole('checkbox', { name: 'Наклеена на слот' })).not.toBeChecked();
      const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY);
      expect(saved.rows.find((item) => item.id === 'a3').phase).toBe('heads');
    } else {
      await expect(head.getByRole('checkbox', { name: 'Совпадают' })).toBeDisabled();
    }
  });
}
