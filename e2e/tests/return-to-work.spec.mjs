import { test, expect } from '@playwright/test';
import { unpackStoredKitState } from '../../frontend/src/api/kit-lifecycle.ts';
import { settledDrawer } from '../helpers/drawer.mjs';
import { pickSelect } from '../helpers/select.mjs';
import { selectDemoActor } from '../helpers/demo-actor.mjs';

// Р-130 (A-14) «Вернуть в работу»: инженер возвращает собранный 502 (К5) в работу, видит
// подтверждение; комплект – К3 на «Упаковке» без пломбы; наладчик упаковывает заново → «Собран».
const KEY = 'smarthome-sdds-registry-v1';
const REASON = 'Замечание ОТК: перепроверить вложения';
const CONFIRM =
  'Вы уверены? Комплект потребуется упаковать повторно, даже если возврат наладчику был ошибочным';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const shots = process.env.NOREWORK_SHOTS_DIR;
const shot = async (page, name) => {
  await page.screenshot({ path: `test-results/${name}`, fullPage: false });
  if (shots) await page.screenshot({ path: `${shots}/${name}`, fullPage: false });
};
const stored = async (page) =>
  unpackStoredKitState(
    JSON.parse(await page.evaluate((key) => localStorage.getItem(key), KEY)),
  ).rows.find((r) => r.id === 'a10');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const image = (name) => ({ name, mimeType: 'image/png', buffer: PNG });

async function openApartment(page, actorId, number) {
  await page.goto('/');
  await expect(button(page, 'Обновить данные')).toBeEnabled();
  await selectDemoActor(page, actorId);
  const all = page.getByRole('tab', { name: /^Все \(/ });
  if (await all.count()) await all.click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(number);
  await button(page, 'Открыть').click();
  const dialog = await settledDrawer(page);
  await expect(
    dialog.getByRole('heading', { name: 'Квартира ' + number, exact: true }),
  ).toBeVisible();
  return dialog;
}

async function tick(scope, name) {
  const box = scope.getByRole('checkbox', { name, exact: true });
  await expect(box).toBeEnabled();
  await scope.locator('label').filter({ hasText: name }).first().click();
  await expect(box).toBeChecked();
}

/** Не чёрная кнопка: фон – акцент или прозрачный/светлый, не тёмно-серый по умолчанию. */
async function expectNotBlack(locator) {
  const rgb = await locator.evaluate((el) => getComputedStyle(el).backgroundColor);
  const [r, g, b, a = 1] = (rgb.match(/[\d.]+/g) || []).map(Number);
  expect(a < 0.5 || r + g + b > 120, rgb).toBe(true);
}

test('Р-130: инженер возвращает К5 в работу, наладчик упаковывает заново и получает «Собран»', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // Демо-инженер – актёр по умолчанию.
  let dialog = await openApartment(page, 'engineer', '502');
  await button(dialog, 'Вернуть в работу').click();
  const form = page.getByRole('dialog', { name: /Вернуть в работу · квартира 502/ });
  await expect(form).toBeVisible();
  const next = button(form, 'Продолжить');
  await expect(next).toBeDisabled();
  await expect(form.getByRole('combobox', { name: 'Наладчик' })).toHaveValue('Наладчик 2');
  await expect(form.getByRole('combobox', { name: 'Вернуть на этап' })).toHaveValue('Упаковка');
  await form.getByRole('textbox', { name: 'Причина возврата' }).fill(REASON);
  await expect(next).toBeEnabled();
  await expectNotBlack(next);
  await shot(page, 'return-form.png');
  await next.click();
  const confirm = page.getByRole('dialog', { name: 'Вернуть квартиру 502 в работу?' });
  await expect(confirm).toContainText(CONFIRM);
  await expect(confirm).toContainText('Этап: Упаковка.');
  await expect(confirm).toContainText('Причина: ' + REASON);
  for (const name of ['Назад', 'Вернуть в работу']) await expectNotBlack(button(confirm, name));
  await shot(page, 'return-confirm.png');
  await button(confirm, 'Вернуть в работу').click();
  await expect(confirm).toHaveCount(0);

  // К3 «В работе» на «Упаковке», пломбы нет, в журнале – кто, причина и этап.
  await expect.poll(async () => (await stored(page)).kitStatus).toBe('K3');
  let row = await stored(page);
  expect(row.sealed).not.toBe(true);
  expect(row.packing).toBeUndefined();
  expect(row.phase).toBe('packing');
  const entry = row.finishJournal.find((e) => e.key === 'return-to-work');
  expect(entry).toMatchObject({ reason: REASON, to: 'packing', by: 'engineer' });
  await expect(dialog.getByRole('group', { name: 'Статус комплекта' })).toContainText('В работе');
  await expect(button(dialog, 'Вернуть в работу')).toHaveCount(0);
  await shot(page, 'card-after-return.png');

  // Наладчик упаковывает заново: новые фото, документ и пломба.
  dialog = await openApartment(page, 'w2', '502');
  const steps = dialog.getByRole('tablist', { name: 'Этапы наладки' });
  await expect(steps.getByRole('tab', { name: 'Упаковка', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const left = dialog.getByRole('region', { name: 'Перенос со стенда и вложения' });
  const right = dialog.getByRole('region', { name: 'Пломба комплекта' });
  const devicePhoto = left.getByLabel(/^Выбрать фото: (?!Открытая коробка)/);
  for (let n = 0; (await devicePhoto.count()) > 0; n++) {
    expect(n).toBeLessThan(20);
    await devicePhoto.first().setInputFiles(image(`d${n}.png`));
    await expect(left.getByLabel(/^Заменить фото: /)).toHaveCount(n + 1);
  }
  await tick(left, 'Комплект перенесён в коробку, на стенде ничего не осталось');
  const doc = page.waitForEvent('download');
  await button(left, 'Сформировать PDF').click();
  await doc;
  await tick(left, 'Схема, состав и инструкции для этой квартиры вложены');
  await left.getByLabel(/^Выбрать фото: Открытая коробка/).setInputFiles(image('box.png'));
  await tick(left, 'Коробка закрыта и готова к опломбированию');
  const seal = page.waitForEvent('download');
  await button(right, 'Скачать PDF').click();
  await seal;
  await tick(right, 'Пломба распечатана, адрес и код читаются');
  await tick(right, 'Пломба физически наклеена на коробку');
  await right
    .getByLabel(/^Выбрать фото: Коробка с наклеенной пломбой/)
    .setInputFiles(image('sealed.png'));
  await expect.poll(async () => (await stored(page)).kitStatus).toBe('K5');
  row = await stored(page);
  expect(row.packing.done).toBeTruthy();
  await button(dialog, 'Вернуться в реестр').click();
  const registryRow = page.getByRole('row').filter({ hasText: '502' }).first();
  await expect(registryRow).toContainText('Собран');
});

test('Р-130: наладчик кнопку не видит; Р-131 – занятый наладчик даёт ошибку API', async ({
  page,
}) => {
  let dialog = await openApartment(page, 'w2', '502');
  await expect(button(dialog, 'Вернуть в работу')).toHaveCount(0);
  // Наладчик 2 продолжает 402: вторую активную сборку ему не вернуть.
  await button(dialog, 'Вернуться в реестр').click();
  dialog = await openApartment(page, 'w2', '402');
  await button(dialog, 'Продолжить работу').click();
  await button(dialog, 'Подтвердить действие').click();
  await expect(page.getByRole('status').filter({ hasText: 'Работа продолжена.' })).toBeVisible();
  dialog = await openApartment(page, 'rp', '502');
  await button(dialog, 'Вернуть в работу').click();
  const form = page.getByRole('dialog', { name: /Вернуть в работу · квартира 502/ });
  await form.getByRole('textbox', { name: 'Причина возврата' }).fill(REASON);
  await pickSelect(form, 'Вернуть на этап', 'Проверка комплекта');
  await button(form, 'Продолжить').click();
  const confirm = page.getByRole('dialog', { name: 'Вернуть квартиру 502 в работу?' });
  await expect(confirm).toContainText('Этап: Проверка комплекта.');
  await button(confirm, 'Вернуть в работу').click();
  await expect(page.getByText('Сначала завершите или приостановите квартиру 402')).toBeVisible();
  expect((await stored(page)).kitStatus).toBe('K5');
});
