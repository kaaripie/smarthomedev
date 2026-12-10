import { test, expect } from '@playwright/test';
import { freshCabinetState, initialRegistryState } from '../../frontend/src/demo/initial-state.mjs';
import { packKitState } from '../../frontend/src/api/kit-lifecycle.mjs';
import { selectDemoActor } from '../helpers/demo-actor.mjs';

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
  await page.getByRole('combobox', { name: 'Деморежим' }).click();
  return page.getByRole('option', { name: 'Сбросить демоданные', exact: true });
}

test('staff can release an unstarted apartment without choosing a replacement', async ({
  page,
}) => {
  await open(page);
  const pick = page.getByRole('checkbox', { name: 'Выбрать квартиру 102', exact: true });
  await pick.focus();
  await pick.press('Space');
  await page.getByRole('button', { name: 'Снять назначение', exact: true }).click();
  const confirm = page.getByRole('region', { name: 'Подтверждение назначения' });
  await expect(confirm.getByRole('combobox')).toHaveCount(0);
  await confirm.getByRole('button', { name: 'Подтвердить снятие' }).click();
  await expect(confirm).toHaveCount(0);
  const row = JSON.parse(await raw(page)).rows.find((r) => r.id === 'a2');
  expect(row.worker).toBeNull();
  expect(row.kitStatus).toBe('K2');
  expect(row.assignmentHistory.at(-1).previousWorkerId).toBe('w1');
});

test('changing demo role is read-only and clears pending assignment', async ({ page }) => {
  await open(page);
  const before = await raw(page);
  const selected = page.getByRole('checkbox', { name: 'Выбрать квартиру 102', exact: true });
  await test.step('Select an apartment using the supported keyboard interaction', async () => {
    await selected.focus();
    await expect(selected).toBeFocused();
    await selected.press('Space');
    await expect(selected).toBeChecked();
  });
  const confirmation = page.getByRole('region', {
    name: 'Подтверждение назначения',
    exact: true,
  });
  await test.step('Open the assignment preview without writes', async () => {
    await page.getByRole('button', { name: 'Назначить наладчика', exact: true }).click();
    await expect(confirmation).toBeVisible();
    expect(await raw(page)).toBe(before);
  });
  await selectDemoActor(page, 'w1');
  await expect(confirmation).toHaveCount(0);
  expect(await raw(page)).toBe(before);
  for (const actorId of ['w2', 'rp']) {
    await selectDemoActor(page, actorId);
    expect(await raw(page)).toBe(before);
  }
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
  const initial = packKitState(freshCabinetState());
  expect(state.revision).toBe(before.revision + 1);
  expect(state.rows).toEqual(initial.rows);
  expect(state.templates).toEqual(initial.templates);
  expect(state.schema).toBe(initial.schema);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Обновить данные', exact: true })).toBeEnabled();
  expect(await raw(page)).toBe(after);
});

test('visible select-all label toggles selection without writing demo data', async ({ page }) => {
  await open(page);
  const before = await raw(page);
  const all = page.getByRole('checkbox', { name: 'Выбрать все показанные', exact: true });
  const apartment = page.getByRole('checkbox', { name: 'Выбрать квартиру 102', exact: true });
  const label = page.getByRole('columnheader').filter({ has: all }).locator('label[for]');
  await test.step('Select the visible rows using the label', async () => {
    await label.click();
    await expect(all).toBeChecked();
    await expect(apartment).toBeChecked();
  });
  await test.step('Clear the visible selection using the same label', async () => {
    await label.click();
    await expect(all).not.toBeChecked();
    await expect(apartment).not.toBeChecked();
    await expect(
      page.getByRole('button', { name: 'Назначить наладчика', exact: true }),
    ).toHaveCount(0);
  });
  expect(await raw(page)).toBe(before);
});
