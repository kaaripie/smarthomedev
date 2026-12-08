import { test, expect } from '@playwright/test';
import { initialRegistryState } from '../../frontend/src/demo/initial-state.mjs';
import { settledDrawer } from '../helpers/drawer.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const KEY = 'smarthome-sdds-registry-v1';
test('one combined account: filter, ordinary assignment to self, confirmed start; no fast claim or worker switch', async ({
  page,
}) => {
  const state = initialRegistryState(),
    row = state.rows.find((r) => r.id === 'a2');
  row.worker = null;
  row.snapshot.positions = [{ code: 'H1', type: 'head-hub', model: 'hub' }];
  await page.addInitScript(({ key, state }) => localStorage.setItem(key, JSON.stringify(state)), {
    key: KEY,
    state,
  });
  await page.goto('/');
  await page.locator('.role').getByRole('combobox').click();
  await page
    .getByRole('tree')
    .getByText(/РП и наладчик Демо/)
    .click();
  const mine = button(page, 'Только мои');
  const select = page.getByRole('checkbox', { name: 'Выбрать квартиру 102', exact: true });
  await mine.click();
  await expect(mine).toHaveAttribute('aria-pressed', 'true');
  await expect(select).toHaveCount(0);
  await mine.click();
  await select.focus();
  await select.press('Space');
  await expect(select).toBeChecked();
  await button(page, 'Назначить наладчика').click();
  const confirmation = page.getByRole('region', { name: 'Подтверждение назначения' });
  await confirmation.getByRole('combobox').click();
  await page
    .getByRole('tree')
    .getByText(/РП и наладчик Демо/)
    .click();
  await button(confirmation, 'Подтвердить назначение').click();
  await expect(confirmation).toHaveCount(0);
  await mine.click();
  await expect(select).toBeVisible();
  await button(page, 'Сведения').click();
  const drawer = await settledDrawer(page);
  await expect(button(drawer, 'Взять квартиру себе')).toHaveCount(0);
  await expect(drawer.getByRole('combobox')).toHaveCount(0);
  const prep = drawer.getByRole('region', { name: 'Подготовка к сборке' });
  for (const checkbox of await prep.getByRole('checkbox').all()) {
    await prep
      .locator('label')
      .filter({ hasText: await checkbox.getAttribute('aria-label') })
      .click();
    await expect(checkbox).toBeChecked();
  }
  await button(prep, 'Начать работу').click();
  await button(prep, 'Подтвердить начало сборки').click();
  await expect(page.getByRole('status').filter({ hasText: 'Сборка начата.' })).toBeVisible();
  const started = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)).rows.find((r) => r.id === 'a2'),
    KEY,
  );
  expect(started.assemblyStart.actorId).toBe('rp2');
  expect(started.worker).toBe('rp2');
});
