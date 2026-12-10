import { unpackStoredKitState } from '../../frontend/src/api/kit-lifecycle.mjs';
import { test, expect } from '@playwright/test';
import { migrateRegistryState } from '../../frontend/src/api/registry-state.mjs';
import { initialRegistryState } from '../../frontend/src/demo/initial-state.mjs';
import { settledDrawer } from '../helpers/drawer.mjs';
import { versionWithWork } from '../helpers/version-with-work.mjs';
import { seedVersionEpisodes } from '../../frontend/src/templates/fixtures/version-episodes.mjs';

const KEY = 'smarthome-sdds-registry-v1';
function fixture() {
  const state = initialRegistryState();
  const current = state.templates.find((item) => item.id === 't1');
  state.templates.push(versionWithWork(current, 't1-e2e-v3'));
  Object.assign(
    state.rows.find((row) => row.id === 'a5'),
    {
      tpl: current.id,
      version: current.version,
      snapshot: structuredClone(current),
    },
  );
  return migrateRegistryState(seedVersionEpisodes(state));
}
const raw = (page) => page.evaluate((key) => localStorage.getItem(key), KEY);
const saved = async (page) => unpackStoredKitState(JSON.parse(await raw(page)));
const findRow = (state, id) => state.rows.find((row) => row.id === id);
const actual = (row) => ({
  tpl: row.tpl,
  version: row.version,
  snapshot: row.snapshot,
  sealed: row.sealed,
  shipped: row.shipped,
});
const button = (page, name) => page.getByRole('button', { name, exact: true });
const confirmation = (page) =>
  page.getByRole('region', { name: 'Подтверждение решения инженера', exact: true });

async function openApartment(page, number) {
  await page.getByRole('tab', { name: /^Все \(/ }).click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(number);
  await expect(page.getByRole('button', { name: 'Открыть', exact: true })).toHaveCount(1);
  await button(page, 'Открыть').click();
  await settledDrawer(page);
  await expect(
    page.getByRole('heading', { name: `Квартира ${number}`, exact: true }),
  ).toBeVisible();
}
async function preview(page) {
  await button(page, 'Применить новую').click();
  await button(page, 'Проверить последствия решения').click();
  await expect(confirmation(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  const state = fixture();
  await page.addInitScript(
    ({ key, state }) => {
      if (location.origin !== 'http://127.0.0.1:4173') return;
      if (!sessionStorage.getItem('e2e-seeded')) {
        localStorage.setItem(key, JSON.stringify(state));
        sessionStorage.setItem('e2e-seeded', '1');
      }
    },
    { key: KEY, state },
  );
  await page.goto('/');
  await expect(button(page, 'Обновить данные')).toBeEnabled();
});

test('keep: validation, read-only preview, confirmation and reload', async ({ page }) => {
  await openApartment(page, '201');
  const before = await saved(page);
  await button(page, 'Оставить прежнюю').click();
  const reason = page.getByRole('textbox', {
    name: 'Обоснование сохранения прежней версии',
    exact: true,
  });
  const prepare = button(page, 'Проверить последствия решения');
  await expect(prepare).toBeDisabled();
  await reason.fill('   ');
  await expect(prepare).toBeDisabled();
  await reason.fill('Согласовано с заказчиком');
  await prepare.click();
  await expect(confirmation(page)).toBeVisible();
  expect(await saved(page)).toEqual(before);
  await button(page, 'Подтвердить решение').click();
  await expect(page.getByRole('status').filter({ hasText: 'Решение сохранено.' })).toBeVisible();
  const after = await saved(page);
  const row = findRow(after, 'a3');
  expect(actual(row)).toEqual(actual(findRow(before, 'a3')));
  expect(row.versionDecisions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        choice: 'keep',
        reason: 'Согласовано с заказчиком',
        version: 3,
      }),
    ]),
  );
  expect(row.changeWork).toBeUndefined();
  expect(row.workCase).toBeUndefined();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Квартира ' + '201', exact: true })).toBeVisible();
  expect(await saved(page)).toEqual(after);
  await expect(button(page, 'Оставить прежнюю')).toHaveCount(0);
});

for (const [id, number, kind, status] of [
  ['a3', '201', 'assembly', 'Ожидает начала'],
  ['a5', '301', 'rework', 'Ожидает начала'],
  ['a6', '302', 'service', 'Подтверждена'],
]) {
  test(`apply: ${kind} preserves actual configuration and persists`, async ({ page }) => {
    await openApartment(page, number);
    const before = await saved(page);
    await preview(page);
    expect(await saved(page)).toEqual(before);
    if (kind === 'service') {
      await expect(confirmation(page)).toContainText('Новый эпизод не создаётся');
    }
    if (kind === 'rework') {
      await expect(confirmation(page)).toContainText(
        'Обязательны повторная упаковка и новая коробка.',
      );
    }
    await button(page, 'Подтвердить решение').click();
    await expect(page.getByRole('status').filter({ hasText: 'Решение сохранено.' })).toBeVisible();
    const after = await saved(page);
    const row = findRow(after, id);
    expect(after.revision).toBe(before.revision + 1);
    expect(after.workSequence).toBe(before.workSequence + 1);
    const previous = findRow(before, id);
    expect(actual(row)).toEqual({
      ...actual(previous),
      sealed: kind === 'rework' ? false : previous.sealed,
    });
    if (kind === 'rework') {
      expect(previous.returnToWork.id).toBe(row.returnToWork.id);
      expect(row.readySnapshot).toEqual(previous.readySnapshot);
      expect(row.returnToWork).toMatchObject({
        kind: 'manual',
        status: 'Активен',
        workId: row.changeWork.id,
      });
    }
    expect(row.workCase.kind).toBe(kind);
    expect(row.workCase.status).toBe(status);
    expect(row.workCase.workId).toBe(row.changeWork.id);
    expect(row.changeWork.target.id).toBe('t1-e2e-v3');
    if (kind === 'rework') expect(row.workCase.requiresRepack).toBe(true);
    if (kind === 'service') expect(row.service).toBe(true);
    await page.reload();
    await expect(
      page.getByRole('region', { name: 'Квартира ' + number, exact: true }),
    ).toBeVisible();
    expect(await saved(page)).toEqual(after);
    await expect(
      page.getByRole('region', { name: 'Решение по версии шаблона', exact: true }),
    ).toContainText(status);
  });
}

test('editing reason invalidates old confirmation', async ({ page }) => {
  await openApartment(page, '201');
  const before = await raw(page);
  await button(page, 'Оставить прежнюю').click();
  const reason = page.getByRole('textbox', {
    name: 'Обоснование сохранения прежней версии',
    exact: true,
  });
  await reason.fill('Первое обоснование');
  await button(page, 'Проверить последствия решения').click();
  await expect(confirmation(page)).toBeVisible();
  await reason.fill('Исправленное обоснование');
  await expect(confirmation(page)).toHaveCount(0);
  expect(await raw(page)).toBe(before);
});

test('cancellation and context switch discard confirmation without writes', async ({ page }) => {
  await openApartment(page, '201');
  const before = await raw(page);
  await preview(page);
  await button(page, 'Отменить решение').click();
  await expect(confirmation(page)).toHaveCount(0);
  await preview(page);
  await button(page, 'Вернуться в реестр').click();
  await expect(confirmation(page)).toHaveCount(0);
  await button(page, 'Открыть').click();
  await expect(confirmation(page)).toHaveCount(0);
  expect(await raw(page)).toBe(before);
});

test('stale revision rejects confirmation without a success notice', async ({ page }) => {
  await openApartment(page, '201');
  await preview(page);
  await page.evaluate((key) => {
    const state = JSON.parse(localStorage.getItem(key));
    state.revision++;
    localStorage.setItem(key, JSON.stringify(state));
  }, KEY);
  const before = await raw(page);
  await button(page, 'Подтвердить решение').click();
  await expect(
    page.getByRole('alert', { name: 'Уведомление' }).filter({ hasText: 'Данные изменились' }),
  ).toBeVisible();
  await expect(confirmation(page)).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Решение сохранено.' })).toHaveCount(0);
  expect(await raw(page)).toBe(before);
});

test('storage write failure rejects confirmation without persisting', async ({ page }) => {
  await openApartment(page, '201');
  await preview(page);
  const before = await raw(page);
  await page.evaluate((key) => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key)
        throw new DOMException('E2E quota', 'QuotaExceededError');
      return original.call(this, name, value);
    };
  }, KEY);
  await button(page, 'Подтвердить решение').click();
  await expect(
    page.getByRole('alert', { name: 'Уведомление' }).filter({ hasText: 'Изменения не сохранены' }),
  ).toBeVisible();
  await expect(confirmation(page)).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Решение сохранено.' })).toHaveCount(0);
  expect(await raw(page)).toBe(before);
});

test('choice switch discards the previous preview', async ({ page }) => {
  await openApartment(page, '201');
  const before = await raw(page);
  await preview(page);
  await button(page, 'Оставить прежнюю').click();
  await expect(confirmation(page)).toHaveCount(0);
  await expect(button(page, 'Проверить последствия решения')).toBeDisabled();
  expect(await raw(page)).toBe(before);
});

test('resident apartment does not expose engineer decision actions', async ({ page }) => {
  await openApartment(page, '401');
  await expect(button(page, 'Оставить прежнюю')).toHaveCount(0);
  await expect(button(page, 'Применить новую')).toHaveCount(0);
});
