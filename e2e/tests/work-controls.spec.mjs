import { test, expect } from '@playwright/test';
import { initialRegistryState } from '../../frontend/src/demo/initial-state.ts';
import { settledDrawer } from '../helpers/drawer.mjs';
import { selectDemoActor } from '../helpers/demo-actor.mjs';
import { pickSelect } from '../helpers/select.mjs';

const KEY = 'smarthome-sdds-registry-v1';
const raw = (page) => page.evaluate((key) => localStorage.getItem(key), KEY);

async function open(page, patch = {}, otherActive = false) {
  const state = initialRegistryState();
  const row = state.rows.find((item) => item.id === 'a3');
  row.phase = 'heads';
  row.snapshot.positions = [{ code: 'H1', type: 'head-speaker', model: 'speaker' }];
  row.bound = { H1: 'head-201' };
  row.headBindings = {
    H1: { status: 'confirmed', deviceId: 'head-201', sn: 'SN-201', model: 'speaker' },
  };
  Object.assign(row, patch);
  if (otherActive) state.rows.find((item) => item.id === 'a2').started = true;
  await page.addInitScript(
    ({ key, value }) => {
      if (location.origin === 'http://127.0.0.1:4173' && !sessionStorage.getItem('work-seeded')) {
        localStorage.setItem(key, JSON.stringify(value));
        sessionStorage.setItem('work-seeded', '1');
      }
    },
    { key: KEY, value: state },
  );
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Приостановить', exact: true })).toHaveCount(0);
  await selectDemoActor(page, 'w1');
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill('201');
  await page.getByRole('button', { name: 'Открыть', exact: true }).click();
  return settledDrawer(page);
}
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const confirmation = (scope) =>
  scope.getByRole('region', {
    name: 'Подтверждение рабочего действия',
    exact: true,
  });

test('pause cancellation is read-only and pause/resume persist without losing bindings', async ({
  page,
}) => {
  const dialog = await open(page);
  const before = await raw(page);
  await button(dialog, 'Приостановить').click();
  await expect(confirmation(dialog)).toBeVisible();
  expect(await raw(page)).toBe(before);
  await button(dialog, 'Отменить действие').click();
  await expect(confirmation(dialog)).toHaveCount(0);
  expect(await raw(page)).toBe(before);
  await button(dialog, 'Приостановить').click();
  await expect(button(dialog, 'Подтвердить действие')).toBeDisabled();
  await pickSelect(dialog, 'Причина паузы', 'Нет оборудования');
  await button(dialog, 'Подтвердить действие').click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Работа приостановлена.' }),
  ).toBeVisible();
  await expect(button(dialog, 'Продолжить работу')).toBeEnabled();
  await expect(dialog.getByRole('checkbox', { name: 'Совпадают', exact: true })).toBeDisabled();
  await button(dialog, 'Продолжить работу').click();
  await expect(page.getByRole('status').filter({ hasText: 'Работа продолжена.' })).toBeVisible();
  const after = await raw(page);
  const row = JSON.parse(after).rows.find((item) => item.id === 'a3');
  expect(row.kitStatus).toBe('K3');
  expect(row.workSessionHistory.map((item) => item.action)).toEqual(['pause', 'resume']);
  expect(row.bound).toEqual({ H1: 'head-201' });
  await page.reload();
  await expect(page.getByRole('region', { name: /^Квартира / })).toBeVisible();
  expect(await raw(page)).toBe(after);
});

test('head identity checkbox saves immediately, preserves the binding and does not finish the stage', async ({
  page,
}) => {
  const dialog = await open(page);
  const head = dialog.getByRole('region', { name: 'Головная позиция H1', exact: true });
  await expect(head).toContainText('SN-201');
  const before = await raw(page);
  // Р-135: галочка «Совпадают» и есть подтверждение, отдельного шага нет.
  await head.getByRole('checkbox', { name: 'Совпадают', exact: true }).press('Space');
  await expect(
    page.getByRole('status').filter({ hasText: 'Сверка головного устройства сохранена.' }),
  ).toBeVisible();
  await expect(confirmation(dialog)).toHaveCount(0);
  await expect(head.getByRole('checkbox', { name: 'Совпадают', exact: true })).toBeChecked();
  expect(await raw(page)).not.toBe(before);
  await expect(head).toContainText('Сверка сохранена. Маркировка ещё не подтверждена.');
  await expect(head.getByRole('checkbox', { name: 'Совпадают', exact: true })).toBeDisabled();
  const after = await raw(page);
  const row = JSON.parse(after).rows.find((item) => item.id === 'a3');
  expect(row.phase).toBe('heads');
  expect(row.bound).toEqual({ H1: 'head-201' });
  expect(row.headIdentityHistory).toHaveLength(1);
  expect(row.sealed).not.toBe(true);
  await page.reload();
  await expect(page.getByRole('region', { name: /^Квартира / })).toBeVisible();
  expect(await raw(page)).toBe(after);
});

test('pending operations block pause and identity confirmation', async ({ page }) => {
  const dialog = await open(page, { checkInProgress: 'test-check' });
  const before = await raw(page);
  await expect(button(dialog, 'Приостановить')).toBeDisabled();
  await expect(dialog.getByRole('checkbox', { name: 'Совпадают', exact: true })).toBeDisabled();
  expect(await raw(page)).toBe(before);
});

test('unknown binding is not presented as a successful transfer', async ({ page }) => {
  const dialog = await open(page, {
    headBindings: {
      H1: { status: 'unknown', deviceId: 'head-201', sn: 'SN-201', model: 'speaker' },
    },
  });
  const head = dialog.getByRole('region', { name: 'Головная позиция H1', exact: true });
  await expect(head).toContainText('Ожидается подтверждённая привязка');
  await expect(head).not.toContainText('Device ID:');
  await expect(head.getByRole('checkbox', { name: 'Совпадают', exact: true })).toBeDisabled();
});

test('another active apartment blocks resume', async ({ page }) => {
  const dialog = await open(page, { paused: true }, true);
  await expect(button(dialog, 'Продолжить работу')).toBeDisabled();
  // Причину и ссылку на другую квартиру показывает плашка блокировки.
  const note = dialog.getByRole('note', { name: 'Продолжить нельзя' });
  await expect(note).toHaveAttribute('data-code', 'OTHER_ACTIVE_APARTMENT');
  await expect(note).toContainText('квартиру 102');
});

const reassignBehindPage = (page) =>
  page.evaluate((key) => {
    const state = JSON.parse(localStorage.getItem(key));
    state.revision++;
    state.rows.find((item) => item.id === 'a3').worker = 'w2';
    localStorage.setItem(key, JSON.stringify(state));
  }, KEY);

async function expectStaleRejected(page, dialog, before) {
  await expect(
    page.getByRole('alert', { name: 'Уведомление' }).filter({ hasText: 'Данные изменились' }),
  ).toBeVisible();
  await expect(confirmation(dialog)).toHaveCount(0);
  await expect(
    page.getByRole('status').filter({ hasText: /Работа приостановлена|Сверка головного/ }),
  ).toHaveCount(0);
  expect(await raw(page)).toBe(before);
}

test('stale pause confirmation does not persist or announce success', async ({ page }) => {
  const dialog = await open(page);
  await button(dialog, 'Приостановить').click();
  await pickSelect(dialog, 'Причина паузы', 'Нет оборудования');
  await reassignBehindPage(page);
  const before = await raw(page);
  await button(dialog, 'Подтвердить действие').click();
  await expectStaleRejected(page, dialog, before);
});

test('stale identity checkbox does not persist or announce success', async ({ page }) => {
  const dialog = await open(page);
  await reassignBehindPage(page);
  const before = await raw(page);
  await dialog.getByRole('checkbox', { name: 'Совпадают', exact: true }).press('Space');
  await expectStaleRejected(page, dialog, before);
});

for (const width of [1280, 1440]) {
  test(`toast fits the window at ${width}px once it has slid in`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const dialog = await open(page);
    await dialog.getByRole('checkbox', { name: 'Совпадают', exact: true }).press('Space');
    const toast = page.getByRole('status', { name: 'Уведомление' });
    await expect(toast).toContainText('Сверка головного устройства сохранена.');
    // Тост въезжает справа; после анимации он целиком в окне с отступом.
    await expect
      .poll(async () => {
        const box = await toast.boundingBox();
        return box.x >= 0 && box.x + box.width <= width - 16 && box.y + box.height <= 900;
      })
      .toBe(true);
  });
}
