import { test, expect } from '@playwright/test';
import { devicePairingDemoState } from '../../frontend/src/demo/device-pairing-demo.ts';
import { settledDrawer } from '../helpers/drawer.mjs';
import { pickSelect } from '../helpers/select.mjs';

const KEY = 'smarthome-sdds-registry-v1';
const stored = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY);
const apartment = async (page, id = 'a3') => (await stored(page)).rows.find((r) => r.id === id);

async function open(page) {
  await page.addInitScript(
    ({ key, value }) => {
      if (!sessionStorage.getItem('pairing-seeded')) {
        localStorage.setItem(key, JSON.stringify(value));
        sessionStorage.setItem('pairing-seeded', '1');
      }
    },
    { key: KEY, value: devicePairingDemoState(10) },
  );
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Обновить данные', exact: true })).toBeEnabled();
  await page.locator('.role').getByRole('combobox').click();
  await page.getByRole('tree').getByText('Наладчик', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill('201');
  await page.getByRole('button', { name: 'Открыть', exact: true }).click();
  const dialog = await settledDrawer(page);
  await dialog.getByRole('button', { name: /^S1 · Основной свет/ }).click();
  return dialog;
}

test('UC-07: search on H1 stops the other apartment search, finds one device and stops', async ({
  page,
}) => {
  const dialog = await open(page);
  const card = dialog.getByRole('region', { name: 'Позиция S1', exact: true });
  await expect(card).toContainText('Поиск на другой голове: H1 · кв. 202');
  await expect(card).toContainText('Не назначен');
  await card.getByRole('button', { name: 'Запустить поиск', exact: true }).click();
  await expect(card).toContainText('Поиск запущен · до нахождения одного устройства');
  let state = await stored(page);
  expect(Object.values(state.pairingSearches).filter((s) => s.active)).toHaveLength(1);
  expect(state.pairingSearches.o1.rowId).toBe('a3');
  await card
    .getByRole('button', { name: 'Эмулировать нахождение устройства', exact: true })
    .click();
  await expect(card.getByRole('group', { name: 'Найденное устройство' })).toContainText(
    'Умный выключатель 2-к AtlasDesign Smart, с опц. нейтралью, белый',
  );
  await expect(card).toContainText('Назначен');
  await expect(card).toContainText('S/N:');
  state = await stored(page);
  const bound = state.rows.find((r) => r.id === 'a3').deviceBindings.S1;
  await expect(card).toContainText(`S/N: ${bound.sn}`);
  await expect(card).not.toContainText(new RegExp(`(?<!SN-)${bound.deviceId}`));
  await expect(card).not.toContainText('Device ID');
  expect(state.pairingSearches.o1.active).toBe(false);
  expect(state.pairingSearches.o1.stopReason).toBe('found');
  await page.screenshot({ path: 'test-results/device-pairing-found.png', fullPage: true });

  await card.getByRole('button', { name: 'Заменить устройство', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Заменить устройство S1?', exact: true });
  await expect(confirm).toContainText('Привязка, проверка и маркировка позиции сбросятся.');
  await expect(confirm).toContainText('Если поиск на головном устройстве запущен, он продолжится.');
  await confirm.getByRole('button', { name: 'Отключить устройство', exact: true }).click();
  await expect(card).toContainText('Не назначен');
  expect((await apartment(page)).bound.S1).toBeUndefined();
});

test('UC-07/UC-11: search blocks pause until stopped, and the paused kit cannot start a new search', async ({
  page,
}) => {
  const dialog = await open(page);
  const card = dialog.getByRole('region', { name: 'Позиция S1', exact: true });
  await card.getByRole('button', { name: 'Запустить поиск', exact: true }).click();
  await expect(card).toContainText('Поиск запущен · до нахождения одного устройства');
  await expect(dialog.getByRole('button', { name: 'Приостановить', exact: true })).toBeDisabled();
  await expect(dialog).toContainText('Дождитесь завершения поиска или операции');
  await card.getByRole('button', { name: 'Остановить поиск', exact: true }).click();
  await dialog.getByRole('button', { name: 'Приостановить', exact: true }).click();
  await pickSelect(dialog, 'Причина паузы', 'Нет оборудования');
  await dialog.getByRole('button', { name: 'Подтвердить действие', exact: true }).click();
  await expect(dialog.getByRole('region', { name: 'Подключение устройств' })).toContainText(
    'Работа приостановлена. Нажмите «Продолжить» в верхнем блоке.',
  );
  await expect(card).toContainText('Поиск не запущен');
  await expect(card.getByRole('button', { name: 'Запустить поиск', exact: true })).toBeDisabled();
  await expect(card.getByRole('button', { name: 'Эмулировать нахождение устройства' })).toHaveCount(
    0,
  );
  const state = await stored(page);
  expect(state.pairingSearches.o1.active).toBe(false);
  expect(state.pairingSearches.o1.stopReason).toBe('manual');
  await page.screenshot({ path: 'test-results/device-pairing-paused.png', fullPage: true });
});

test('UC-07: extra device is shown separately and removed with confirmation', async ({ page }) => {
  const dialog = await open(page);
  await dialog
    .getByRole('button', { name: 'Смоделировать лишнее устройство', exact: true })
    .click();
  const extras = dialog.getByRole('region', { name: 'Лишние физические приборы', exact: true });
  await expect(extras).toContainText('Лишнее устройство со стенда');
  await extras.getByRole('button', { name: 'Убрать из комплекта', exact: true }).click();
  const confirm = dialog.getByRole('region', { name: 'Исключить лишнее устройство', exact: true });
  await confirm.getByRole('button', { name: 'Прибор убран, исключить', exact: true }).click();
  await expect(extras).toHaveCount(0);
});
