import { test, expect } from '@playwright/test';
import { initialRegistryState } from '../../frontend/src/demo/initial-state.ts';
import { settledDrawer } from '../helpers/drawer.mjs';
import { pickSelect } from '../helpers/select.mjs';

const KEY = 'smarthome-sdds-registry-v1';
const raw = (page) => page.evaluate((key) => localStorage.getItem(key), KEY);

async function open(page, verified) {
  const state = initialRegistryState();
  const row = state.rows.find((item) => item.id === 'a3');
  row.phase = 'heads';
  row.snapshot.positions = [{ code: 'H1', type: 'head-speaker', model: 'speaker' }];
  row.bound = { H1: 'head-201' };
  row.headBindings = {
    H1: { status: 'confirmed', deviceId: 'head-201', sn: 'SN-201', model: 'speaker' },
  };
  if (verified) {
    row.headIdentityChecks = {
      H1: { token: JSON.stringify([row.tpl, row.version, 'H1', 'head-201', 'SN-201', 'speaker']) },
    };
  }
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
  await page.getByRole('button', { name: 'Открыть', exact: true }).click();
  return settledDrawer(page);
}

test('labels cannot be prepared before the current head identity is verified', async ({ page }) => {
  const dialog = await open(page, false);
  const before = await raw(page);
  await expect(
    dialog.getByRole('button', { name: 'Напечатать наклейки', exact: true }),
  ).toBeDisabled();
  await expect(dialog.getByTitle('Пара этикеток H1', { exact: true })).toHaveCount(0);
  expect(await raw(page)).toBe(before);
});

test('preview, repeated print dialog and close never confirm physical marking', async ({
  page,
}) => {
  const dialog = await open(page, true);
  const before = await raw(page);
  await dialog.getByRole('button', { name: 'Напечатать наклейки', exact: true }).click();
  const print = dialog.getByRole('button', { name: 'Печатать пару этикеток', exact: true });
  await expect(print).toBeEnabled();
  const labels = page.frameLocator('iframe[title="Пара этикеток H1"]').locator('.label');
  await expect(labels).toHaveText(['H1', 'H1']);
  const dimensions = await labels
    .first()
    .locator('svg')
    .evaluate((svg) => ({
      width: svg.getAttribute('width'),
      height: svg.getAttribute('height'),
      weight: svg.querySelector('text').getAttribute('font-weight'),
    }));
  expect(dimensions).toEqual({ width: '8mm', height: '6mm', weight: '700' });
  await page.evaluate(() => {
    window.labelPrintCalls = 0;
    document.querySelector('iframe[title="Пара этикеток H1"]').contentWindow.print = () => {
      window.labelPrintCalls++;
    };
  });
  await print.click();
  await print.click();
  expect(await page.evaluate(() => window.labelPrintCalls)).toBe(2);
  await expect(
    dialog.getByRole('checkbox', { name: 'Наклеена на устройство', exact: true }),
  ).not.toBeChecked();
  await expect(
    dialog.getByRole('checkbox', { name: 'Наклеена на слот', exact: true }),
  ).not.toBeChecked();
  expect(await raw(page)).toBe(before);
  await dialog.getByRole('button', { name: 'Закрыть макет', exact: true }).click();
  await expect(dialog.getByTitle('Пара этикеток H1', { exact: true })).toHaveCount(0);
  expect(await raw(page)).toBe(before);
});

test('pausing discards the old preview and blocks new label preparation', async ({ page }) => {
  const dialog = await open(page, true);
  await dialog.getByRole('button', { name: 'Напечатать наклейки', exact: true }).click();
  await expect(dialog.getByTitle('Пара этикеток H1', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Приостановить', exact: true }).click();
  await pickSelect(dialog, 'Причина паузы', 'Нет оборудования');
  await dialog.getByRole('button', { name: 'Подтвердить действие', exact: true }).click();
  await expect(dialog.getByTitle('Пара этикеток H1', { exact: true })).toHaveCount(0);
  await expect(
    dialog.getByRole('button', { name: 'Напечатать наклейки', exact: true }),
  ).toBeDisabled();
  const saved = JSON.parse(await raw(page)).rows.find((item) => item.id === 'a3');
  expect(saved.phase).toBe('heads');
  expect(saved.headMarkings).toBeUndefined();
});
