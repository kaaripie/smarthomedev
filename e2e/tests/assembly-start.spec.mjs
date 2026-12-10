import { test, expect } from '@playwright/test';
import { initialRegistryState } from '../../frontend/src/demo/initial-state.mjs';
import { settledDrawer } from '../helpers/drawer.mjs';
import { selectDemoActor } from '../helpers/demo-actor.mjs';

const KEY = 'smarthome-sdds-registry-v1';

test('старый сид: после уведомления наладчик w2 берёт квартиру 102 и начинает сборку', async ({
  page,
}) => {
  const old = initialRegistryState();
  delete old.demoSeedVersion;
  for (const row of old.rows.filter((r) => r.started || r.sealed || r.resident)) delete row.worker;
  await page.addInitScript(
    ({ key, old }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(old));
    },
    { key: KEY, old },
  );
  await page.goto('/');
  await expect(page.getByRole('alert', { name: 'Уведомление' })).toContainText(
    'Демоданные устарели и сброшены',
  );
  await selectDemoActor(page, 'w2');
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill('102');
  await page.getByRole('button', { name: 'Открыть', exact: true }).click();
  const drawer = await settledDrawer(page);
  await drawer.getByRole('button', { name: 'Взять квартиру себе', exact: true }).click();
  await drawer.getByRole('button', { name: 'Подтвердить самоназначение', exact: true }).click();
  const prep = drawer.getByRole('region', { name: 'Подготовка к сборке', exact: true });
  await expect(prep).toBeVisible();
  for (const box of await prep.getByRole('checkbox').all()) {
    if (!(await box.isChecked()))
      await prep
        .locator('label')
        .filter({ hasText: await box.getAttribute('aria-label') })
        .click();
  }
  await prep.getByRole('button', { name: 'Начать работу', exact: true }).click();
  await prep.getByRole('button', { name: 'Подтвердить начало сборки', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        (k) => JSON.parse(localStorage.getItem(k)).rows.find((r) => r.number === '102').kitStatus,
        KEY,
      ),
    )
    .toBe('K3');
  await page.reload();
  await expect(
    drawer.getByRole('tab', { name: 'Головные устройства', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('alert', { name: 'Уведомление' })).toHaveCount(0);
});

test('preparation gates start, cancels without writes and persists a confirmed start', async ({
  page,
}) => {
  const state = initialRegistryState();
  state.rows.find((row) => row.id === 'a3').paused = true;
  state.rows.find((row) => row.id === 'a2').snapshot.positions = [
    { code: 'H1', type: 'head-hub', model: 'hub' },
    { code: 'S1', type: 'S', model: 'SBDV-00200-white' },
  ];
  await page.addInitScript(
    ({ key, state }) => {
      if (
        location.origin === 'http://127.0.0.1:4173' &&
        !sessionStorage.getItem('assembly-seeded')
      ) {
        localStorage.setItem(key, JSON.stringify(state));
        sessionStorage.setItem('assembly-seeded', '1');
      }
    },
    { key: KEY, state },
  );
  await page.goto('/');
  const role = page.locator('.role').getByRole('combobox');
  await role.click();
  await page.getByRole('tree').getByText('Наладчик', { exact: true }).click();
  await expect(role).toHaveValue('Наладчик');
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill('102');
  await page.getByRole('button', { name: 'Открыть', exact: true }).click();
  const dialog = await settledDrawer(page);
  const preparation = dialog.getByRole('region', { name: 'Подготовка к сборке', exact: true });
  const start = preparation.getByRole('button', { name: 'Начать работу', exact: true });
  const preview = preparation.getByRole('region', {
    name: 'Подтверждение начала сборки',
    exact: true,
  });
  const devices = preparation.getByRole('checkbox', { name: 'Весь состав приборов подготовлен' });
  const before = await page.evaluate((key) => localStorage.getItem(key), KEY);
  const inventory = dialog.getByRole('complementary', { name: 'Комнаты и устройства' });
  const tabs = dialog.getByRole('tablist', { name: 'Этапы наладки' });
  await expect(tabs.getByRole('tab')).toHaveCount(5);
  await tabs.getByRole('tab', { name: 'Устройства', exact: true }).click();
  // Legacy-позиция {code,type,model}: у двух клавиш — разные имена по умолчанию из каталога, без «undefined».
  const keys = inventory.getByRole('button', { name: /^S1 · / });
  await expect(keys).toHaveCount(2);
  await expect(inventory).not.toContainText('undefined');
  const left = inventory.getByRole('button', {
    name: /^S1 · Свет — левая клавиша 2-к выключатель \(левая\)/,
  });
  const right = inventory.getByRole('button', {
    name: /^S1 · Свет — правая клавиша 2-к выключатель \(правая\)/,
  });
  await expect(left).toHaveCount(1);
  await expect(right).toHaveCount(1);
  await left.click();
  await expect(left).toHaveAttribute('aria-pressed', 'true');
  await expect(right).toHaveAttribute('aria-pressed', 'false');
  await expect(tabs.getByRole('tab', { name: 'Устройства', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(dialog.getByRole('tabpanel')).toContainText('S1');
  await expect(dialog.getByRole('tabpanel')).toContainText('Можно просмотреть этап.');
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe(before);
  await tabs.getByRole('tab', { name: 'Подготовка', exact: true }).click();
  async function toggle(checkbox) {
    const wasChecked = await checkbox.isChecked();
    await preparation
      .locator('label')
      .filter({ hasText: await checkbox.getAttribute('aria-label') })
      .click();
    await expect(checkbox).toBeChecked({ checked: !wasChecked });
  }
  await expect(preparation).toContainText('Физических приборов: 2');
  await expect(start).toBeDisabled();
  await expect(
    preparation.getByRole('checkbox', { name: 'Рабочий стенд подготовлен' }),
  ).toBeDisabled();
  await toggle(devices);
  for (const checkbox of await preparation.getByRole('checkbox').all()) {
    if (!(await checkbox.isChecked())) await toggle(checkbox);
  }
  await start.click();
  await expect(preview).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe(before);
  await toggle(devices);
  await expect(preview).toHaveCount(0);
  await expect(start).toBeDisabled();
  await toggle(devices);
  for (const checkbox of await preparation.getByRole('checkbox').all()) {
    if (!(await checkbox.isChecked())) await toggle(checkbox);
  }
  await start.click();
  await preparation.getByRole('button', { name: 'Отменить начало сборки', exact: true }).click();
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe(before);
  await start.click();
  await preparation.getByRole('button', { name: 'Подтвердить начало сборки', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Сборка начата.' })).toBeVisible();
  await expect(dialog.locator('.installer-status')).toContainText('В работе');
  const after = await page.evaluate((key) => localStorage.getItem(key), KEY);
  const row = JSON.parse(after).rows.find((item) => item.id === 'a2');
  expect(row.kitStatus).toBe('K3');
  expect(row.assemblyStart.actorId).toBe('w1');
  expect(row.version).toBe(2);
  await page.reload();
  await expect(page.getByRole('region', { name: /^Квартира / })).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe(after);
});
