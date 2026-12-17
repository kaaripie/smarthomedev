import { test, expect } from '@playwright/test';
import { createDemoApi } from '../../frontend/src/api/demo.ts';
import { packKitState } from '../../frontend/src/api/kit-lifecycle.ts';
import { initialRegistryState } from '../../frontend/src/demo/initial-state.ts';
import { settledDrawer } from '../helpers/drawer.mjs';

const KEY = 'smarthome-sdds-registry-v1';
function fixture() {
  const state = initialRegistryState();
  delete state.rows.find((row) => row.id === 'a2').worker;
  return state;
}
function setup(state = fixture()) {
  const store = {
    value: JSON.stringify(state),
    writes: 0,
    fail: false,
    getItem() {
      return this.value;
    },
    setItem(key, value) {
      if (this.fail) throw new Error('Storage unavailable');
      this.value = value;
      this.writes++;
    },
  };
  return { store, api: createDemoApi(store) };
}
const command = (extra = {}) => ({
  role: 'tech',
  actorId: 'w1',
  rowId: 'a2',
  expectedRevision: 0,
  ...extra,
});

test('self-assignment records its actor without starting work or changing configuration', async () => {
  const state = fixture();
  const expected = packKitState(state);
  const original = expected.rows.find((row) => row.id === 'a2');
  const { api, store } = setup(state);
  await api.takeAvailableApartment(command());
  const after = JSON.parse(store.value);
  const row = after.rows.find((item) => item.id === 'a2');
  const { worker, assignmentHistory, ...rest } = row;
  expect(rest).toEqual(original);
  expect(worker).toBe('w1');
  expect(assignmentHistory).toHaveLength(1);
  expect(assignmentHistory[0]).toMatchObject({
    action: 'self-assign',
    actorId: 'w1',
    workerId: 'w1',
    revision: 1,
  });
  expect(Number.isNaN(Date.parse(assignmentHistory[0].at))).toBe(false);
  expect(after.revision).toBe(1);
  expect(after.workSequence).toBe(state.workSequence);
  expect(after.rows.filter((item) => item.id !== 'a2')).toEqual(
    expected.rows.filter((item) => item.id !== 'a2'),
  );
  const saved = store.value;
  await expect(api.takeAvailableApartment(command())).rejects.toMatchObject({ code: 'CONFLICT' });
  await expect(api.takeAvailableApartment(command({ expectedRevision: 1 }))).rejects.toMatchObject({
    code: 'BLOCKED',
  });
  expect(store.value).toBe(saved);
  expect(store.writes).toBe(1);
});

test('other roles and unknown demo actors cannot self-assign', async () => {
  const { api, store } = setup();
  const before = store.value;
  for (const role of ['engineer', 'rp', 'admin', 'unknown']) {
    await expect(api.takeAvailableApartment(command({ role }))).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  }
  await expect(api.takeAvailableApartment(command({ actorId: 'unknown' }))).rejects.toMatchObject({
    code: 'VALIDATION',
  });
  expect(store.value).toBe(before);
  expect(store.writes).toBe(0);
});

test('unsafe, assigned and unready apartments cannot be claimed; a pending version alone does not block', async () => {
  for (const patch of [
    { worker: 'w2' },
    { tpl: undefined, version: undefined, snapshot: undefined },
    { started: true },
    { paused: true },
    { checkInProgress: 'test-check' },
    { sealed: true },
    { shipped: true },
    { resident: true },
    { service: true },
    // Р-133: единственная работа квартиры – сервис; прочие старые workCase отбрасываются.
    { workCase: { id: 'existing', kind: 'service' } },
  ]) {
    const state = fixture();
    Object.assign(
      state.rows.find((row) => row.id === 'a2'),
      patch,
    );
    const { api, store } = setup(state);
    const before = store.value;
    await expect(api.takeAvailableApartment(command())).rejects.toMatchObject({ code: 'BLOCKED' });
    expect(store.value).toBe(before);
    expect(store.writes).toBe(0);
  }
  const state = fixture();
  state.templates.push({
    ...state.templates.find((item) => item.id === 't1'),
    id: 't1-claim-v3',
    version: 3,
  });
  const { api, store } = setup(state);
  await api.takeAvailableApartment(command());
  expect(store.writes).toBe(1);
});

test('a stale revision cannot claim a free apartment', async () => {
  const { api, store } = setup();
  const before = store.value;
  await expect(api.takeAvailableApartment(command({ expectedRevision: 1 }))).rejects.toMatchObject({
    code: 'CONFLICT',
  });
  expect(store.value).toBe(before);
});

test('storage failure preserves the previous assignment and audit', async () => {
  const { api, store } = setup();
  const before = store.value;
  store.fail = true;
  await expect(api.takeAvailableApartment(command())).rejects.toMatchObject({ code: 'STORAGE' });
  expect(store.value).toBe(before);
  expect(store.writes).toBe(0);
});

test('a malformed assignment history is not overwritten', async () => {
  const state = fixture();
  state.rows.find((row) => row.id === 'a2').assignmentHistory = {};
  const { api, store } = setup(state);
  const before = store.value;
  await expect(api.takeAvailableApartment(command())).rejects.toMatchObject({ code: 'CORRUPT' });
  expect(store.value).toBe(before);
});

test('two demo actors cannot claim the same apartment with one revision', async () => {
  const { api, store } = setup();
  const results = await Promise.allSettled([
    api.takeAvailableApartment(command()),
    api.takeAvailableApartment(command({ actorId: 'w2' })),
  ]);
  expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter((item) => item.status === 'rejected')).toHaveLength(1);
  expect(store.writes).toBe(1);
  expect(
    JSON.parse(store.value).rows.find((row) => row.id === 'a2').assignmentHistory,
  ).toHaveLength(1);
});

async function openFreeApartment(page) {
  await page.addInitScript(
    ({ key, state }) => {
      if (location.origin === 'http://127.0.0.1:4173' && !sessionStorage.getItem('claim-seeded')) {
        localStorage.setItem(key, JSON.stringify(state));
        sessionStorage.setItem('claim-seeded', '1');
      }
    },
    { key: KEY, state: fixture() },
  );
  await page.goto('/');
  const role = page.locator('.role').getByRole('combobox');
  await expect(role).toHaveValue('Инженер');
  await role.click();
  await page.getByRole('tree').getByText('Наладчик', { exact: true }).click();
  await expect(role).toHaveValue('Наладчик');
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill('102');
  await page.getByRole('button', { name: 'Открыть', exact: true }).click();
  return settledDrawer(page);
}

test('UI preview and cancel are read-only; confirmed assignment survives reload', async ({
  page,
}) => {
  const dialog = await openFreeApartment(page);
  const before = await page.evaluate((key) => localStorage.getItem(key), KEY);
  const take = dialog.getByRole('button', { name: 'Взять квартиру себе', exact: true });
  const preview = dialog.getByRole('region', { name: 'Подтверждение самоназначения', exact: true });
  await take.click();
  await expect(preview).toContainText('Наладчик 1');
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe(before);
  await dialog.getByRole('button', { name: 'Отменить самоназначение', exact: true }).click();
  await expect(preview).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe(before);
  await take.click();
  await dialog.getByRole('button', { name: 'Подтвердить самоназначение', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Квартира назначена вам. Работа не начата.' }),
  ).toBeVisible();
  await expect(dialog.locator('.installer-status')).toContainText('Наладчик 1');
  await expect(take).toHaveCount(0);
  const after = await page.evaluate((key) => localStorage.getItem(key), KEY);
  const row = JSON.parse(after).rows.find((item) => item.id === 'a2');
  expect(row.worker).toBe('w1');
  expect(row.kitStatus).toBe('K2');
  expect(row.version).toBe(2);
  await page.reload();
  await expect(page.getByRole('region', { name: /^Квартира / })).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe(after);
});

test('UI stale confirmation does not persist or announce success', async ({ page }) => {
  const dialog = await openFreeApartment(page);
  await dialog.getByRole('button', { name: 'Взять квартиру себе', exact: true }).click();
  await page.evaluate((key) => {
    const state = JSON.parse(localStorage.getItem(key));
    state.revision++;
    localStorage.setItem(key, JSON.stringify(state));
  }, KEY);
  const before = await page.evaluate((key) => localStorage.getItem(key), KEY);
  await dialog.getByRole('button', { name: 'Подтвердить самоназначение', exact: true }).click();
  await expect(
    page.getByRole('alert', { name: 'Уведомление' }).filter({ hasText: 'Данные изменились' }),
  ).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Квартира назначена вам.' })).toHaveCount(
    0,
  );
  await expect(
    dialog.getByRole('region', { name: 'Подтверждение самоназначения', exact: true }),
  ).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), KEY)).toBe(before);
});
