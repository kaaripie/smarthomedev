import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { selectDemoActor } from '../helpers/demo-actor.mjs';

// UC04, Р-133: начатые комплекты остаются на своей версии, К1–К2 идут за последней
// опубликованной; правки опубликованного плана нет; черновик правит один инженер.
const KEY = 'smarthome-sdds-registry-v1';
const SHOTS = process.env.TEMPLATES_SHOTS_DIR;
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const dialog = (page) => page.getByRole('dialog');
const state = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY);
const row = async (page, id) => (await state(page)).rows.find((r) => r.id === id);
const shot = async (page, name) => {
  await page.screenshot({ path: `test-results/${name}.png` });
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

async function openNewDraft(page) {
  await page.goto('/#/objects/o1/templates/t1');
  await button(page, 'Новая версия шаблона').click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
  await expect(button(page, 'Сохранить черновик')).toBeVisible();
}

async function addRoom(page, name) {
  await button(page, '＋ Комната').click();
  await dialog(page).getByRole('textbox').first().fill(name);
  await button(dialog(page), 'Добавить').click();
}

async function publish(page, reason) {
  await button(page, 'Опубликовать').click();
  await dialog(page).getByRole('textbox').fill(reason);
  await button(dialog(page), 'Опубликовать').click();
  await expect(page.getByText('v3 · Опубликованная версия')).toBeVisible();
}

test('п.1: после публикации v3 начатые комплекты остаются на своей версии, К1–К2 – на v3', async ({
  page,
}) => {
  // Сид: 102 – К2 на v2, 201 – К3 на v2, 503 – начата на v1 (Однокомнатная).
  await openNewDraft(page);
  await addRoom(page, 'Гардеробная');
  await publish(page, 'Добавлена гардеробная');
  await expect(button(page, 'Решения по квартирам')).toHaveCount(0);
  await shot(page, 'lock-01-published-no-decisions');

  // К2 102 автоматически на v3; начатая 201 (К3) – на v2; 503 – на v1; отгруженная 302 – на v2.
  expect(await row(page, 'a2')).toMatchObject({ kitStatus: 'K2', version: 3 });
  expect(await row(page, 'a3')).toMatchObject({ kitStatus: 'K3', version: 2 });
  expect((await row(page, 'a11')).version).toBe(1);
  expect((await row(page, 'a6')).version).toBe(2);
  const started = (await row(page, 'a3')).snapshot.rooms.map((r) => r.name);
  expect(started).not.toContain('Гардеробная');
  await page.goto('/');
  await page.getByRole('tab', { name: /^Все \(/ }).click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill('201');
  await button(page, 'Открыть').click();
  const card = page.getByRole('region', { name: 'Квартира 201', exact: true });
  await expect(card).toBeVisible();
  await expect(button(card, 'Обновить')).toHaveCount(0);
  await expect(button(card, 'Оставить как было')).toHaveCount(0);
  await shot(page, 'lock-02-started-201-stays');
});

test('п.2–3: опубликованная версия только для чтения, без правки размещения и удаления; один черновик', async ({
  page,
}) => {
  await page.goto('/#/objects/o1/templates/t1');
  await expect(page.getByText('v2 · Опубликованная версия')).toBeVisible();
  await expect(page.getByText('Только чтение')).toBeVisible();
  for (const name of ['Правка размещения', 'Удалить черновик', 'Удалить', 'Сохранить черновик'])
    await expect(button(page, name)).toHaveCount(0);
  await shot(page, 'lock-03-published-read-only');

  await openNewDraft(page);
  await addRoom(page, 'Кладовая');
  await button(page, 'Сохранить черновик').click();
  await expect(page.getByTestId('dirty-flag')).toHaveText('');
  // Второго черновика нет: «Новая версия шаблона» ведёт в существующий.
  await page.goto('/#/objects/o1/templates/t1');
  await button(page, 'Новая версия шаблона').click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
  await expect(page.getByText('Кладовая').first()).toBeVisible();
  const drafts = (await state(page)).templates.filter((t) => t.family === 't1' && !t.published);
  expect(drafts.map((t) => t.id)).toEqual(['t3']);
});

test('п.4: черновик у другого инженера – уведомление, только чтение; РП интегратора снимает блокировку (Р-137)', async ({
  page,
}) => {
  await openNewDraft(page);
  expect((await state(page)).templateLocks?.t3).toMatchObject({ by: expect.any(String) });
  // Выход из редактора освобождает блокировку.
  await page.goto('/#/objects/o1/templates');
  await expect.poll(async () => (await state(page)).templateLocks?.t3).toBeUndefined();

  // Черновик берёт другой инженер (вторая сессия в демо – запись блокировки в хранилище).
  await page.evaluate((key) => {
    const value = JSON.parse(localStorage.getItem(key));
    const now = Date.now();
    value.templateLocks = {
      ...(value.templateLocks || {}),
      t3: {
        by: 'u-eng2',
        byName: 'Инженер Второй',
        since: new Date(now).toISOString(),
        expiresAt: new Date(now + 10 * 60 * 1000).toISOString(),
      },
    };
    localStorage.setItem(key, JSON.stringify(value));
  }, KEY);
  await page.goto('/#/objects/o1/templates/t3');
  const notice = page.getByRole('status', { name: 'Редактирует Инженер Второй', exact: true });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('только на чтение');
  await expect(page.getByText('Только чтение')).toBeVisible();
  await expect(button(page, 'Сохранить черновик')).toHaveCount(0);
  await expect(button(page, 'Опубликовать')).toHaveCount(0);
  await expect(button(notice, 'Снять блокировку')).toHaveCount(0);
  await shot(page, 'lock-04-engineer-read-only');

  // Администратору шаблон только на чтение, снять блокировку он не может.
  await selectDemoActor(page, 'admin');
  await page.goto('/#/objects/o1/templates/t3');
  await expect(page.getByRole('status', { name: 'Редактирует Инженер Второй' })).toBeVisible();
  await expect(
    button(page.getByRole('status', { name: 'Редактирует Инженер Второй' }), 'Снять блокировку'),
  ).toHaveCount(0);

  await selectDemoActor(page, 'rp');
  await page.goto('/#/objects/o1/templates/t3');
  const adminNotice = page.getByRole('status', { name: 'Редактирует Инженер Второй' });
  await expect(button(adminNotice, 'Снять блокировку')).toBeVisible();
  await shot(page, 'lock-05-rp-release');
  await button(adminNotice, 'Снять блокировку').click();
  await expect(adminNotice).toHaveCount(0);
  expect((await state(page)).templateLocks?.t3).toBeUndefined();
  await expect(button(page, 'Сохранить черновик')).toHaveCount(0);

  await selectDemoActor(page, 'engineer');
  await page.goto('/#/objects/o1/templates/t3');
  await expect(button(page, 'Сохранить черновик')).toBeVisible();
  await expect(page.getByRole('status', { name: /^Редактирует / })).toHaveCount(0);
  await shot(page, 'lock-06-engineer-edits-again');
});
