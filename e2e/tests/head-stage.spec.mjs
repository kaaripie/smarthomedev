import { test, expect } from '@playwright/test';
import { headStageDemoState } from '../../frontend/src/demo/head-stage-api.mjs';
import { headIdentityState } from '../../frontend/src/api/work-session.mjs';
import { settledDrawer } from '../helpers/drawer.mjs';

const KEY = 'smarthome-sdds-registry-v1';
const raw = (page) => page.evaluate((key) => localStorage.getItem(key), KEY);

async function open(page) {
  const state = headStageDemoState(10);
  const row = state.rows.find((item) => item.id === 'a3');
  const token = headIdentityState(state, row, 'w1', 'H1').token;
  row.headIdentityChecks = { H1: { token } };
  row.headMarkings = { H1: { token } };
  await page.addInitScript(
    ({ key, value }) => {
      if (
        location.origin === 'http://127.0.0.1:4173' &&
        !sessionStorage.getItem('head-stage-seeded')
      ) {
        localStorage.setItem(key, JSON.stringify(value));
        sessionStorage.setItem('head-stage-seeded', '1');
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
  return settledDrawer(page);
}

test('preview is read-only and the last confirmed check opens devices once', async ({ page }) => {
  const dialog = await open(page);
  const before = await raw(page);
  await dialog
    .getByRole('textbox', { name: 'Наблюдение H1-response', exact: true })
    .fill('Звук слышен');
  await dialog.getByRole('button', { name: 'Проверка пройдена', exact: true }).click();
  expect(await raw(page)).toBe(before);
  await dialog.getByRole('button', { name: 'Отменить действие', exact: true }).click();
  expect(await raw(page)).toBe(before);
  await dialog.getByRole('button', { name: 'Проверка пройдена', exact: true }).click();
  await dialog.getByRole('button', { name: 'Сохранить результат проверки', exact: true }).click();
  await expect(
    dialog.getByRole('region', { name: 'Состав этапа устройств', exact: true }),
  ).toBeVisible();
  const after = await raw(page);
  const row = JSON.parse(after).rows.find((item) => item.id === 'a3');
  expect(row.phase).toBe('devices');
  expect(row.headStageHistory).toHaveLength(1);
  expect(row.sealed).not.toBe(true);
  await page.reload();
  await expect(page.getByRole('region', { name: /^Квартира / })).toBeVisible();
  expect(await raw(page)).toBe(after);
});

test('negative result blocks completion and retry preserves the earlier attempt', async ({
  page,
}) => {
  const dialog = await open(page);
  const input = dialog.getByRole('textbox', { name: 'Наблюдение H1-response', exact: true });
  await input.fill('Звука нет');
  await dialog.getByRole('button', { name: 'Проверка не пройдена', exact: true }).click();
  await dialog.getByRole('button', { name: 'Сохранить результат проверки', exact: true }).click();
  await expect(
    dialog.getByRole('region', { name: 'Обязательные проверки H1', exact: true }),
  ).toContainText('Звука нет');
  expect(JSON.parse(await raw(page)).rows.find((item) => item.id === 'a3').phase).toBe('heads');
  await input.fill('Звук восстановлен');
  await dialog.getByRole('button', { name: 'Проверка пройдена', exact: true }).click();
  await dialog.getByRole('button', { name: 'Сохранить результат проверки', exact: true }).click();
  await expect(
    dialog.getByRole('region', { name: 'Состав этапа устройств', exact: true }),
  ).toBeVisible();
  expect(
    JSON.parse(await raw(page)).rows.find((item) => item.id === 'a3').headCheckHistory,
  ).toHaveLength(2);
});

test('the registry has smaller text, no internal cell borders and a row hover', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Обновить данные', exact: true })).toBeEnabled();
  const cell = page
    .getByRole('region', { name: 'Реестр квартир', exact: true })
    .locator('tbody td')
    .first();
  const readStyle = () =>
    cell.evaluate((element) => {
      const css = getComputedStyle(element);
      return {
        top: css.borderTopWidth,
        right: css.borderRightWidth,
        bottom: css.borderBottomWidth,
        left: css.borderLeftWidth,
        size: css.fontSize,
        background: css.backgroundColor,
      };
    });
  const before = await readStyle();
  expect([before.top, before.right, before.bottom, before.left]).toEqual([
    '0px',
    '0px',
    '0px',
    '0px',
  ]);
  expect(before.size).toBe('14px');
  await cell.hover();
  expect((await readStyle()).background).not.toBe(before.background);
});
