import { unpackStoredKitState } from '../../frontend/src/api/kit-lifecycle.ts';
import { test, expect } from '@playwright/test';
import { finishSeedViaDeviceApi } from '../helpers/finish-seed.mjs';
import { finishDemoState } from '../../frontend/src/assembly_finish/test-fixtures.ts';
import { settledDrawer } from '../helpers/drawer.mjs';
import { pickSelect } from '../helpers/select.mjs';

// UC-09/UC-10 в основном приложении: роль «Наладчик», карточка квартиры 201, шаги 4–5.
// Узкий сценарий, НЕ полный путь: этап «Устройства» пройден штатными командами UC-08 через API ЛК
// в node (helpers/finish-seed.mjs), переход в «Проверку комплекта» сделал сервер.
// Полный путь от новой квартиры — assembly-wizard.spec.mjs.
const KEY = 'smarthome-sdds-registry-v1';
const raw = (page) => page.evaluate((key) => localStorage.getItem(key), KEY);
const apartment = async (page) =>
  unpackStoredKitState(JSON.parse(await raw(page))).rows.find((r) => r.id === 'a3');

const seed = () => finishSeedViaDeviceApi();

async function open(page, pending = seed()) {
  const state = await pending;
  await page.addInitScript(
    ({ key, value }) => {
      if (!sessionStorage.getItem('finish-seeded')) {
        localStorage.setItem(key, JSON.stringify(value));
        sessionStorage.setItem('finish-seeded', '1');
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

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const image = (name) => ({ name, mimeType: 'image/png', buffer: PNG });
const item = (dialog, key) => dialog.locator(`[data-final="${key}"]`);

test('Р-133: newer published version does not block packing or final tests of a started kit', async ({
  page,
}) => {
  const state = await seed();
  const row = state.rows.find((r) => r.id === 'a3');
  const current = state.templates.find((t) => t.id === row.tpl);
  state.templates.push({ ...current, id: 'waiting-next', version: current.version + 1 });
  const dialog = await open(page, state);
  await dialog.getByRole('tab', { name: 'Упаковка', exact: true }).click();
  await expect(dialog).not.toContainText('ожидается решение инженера по версии');
  await expect(dialog.getByRole('tab', { name: 'Проверка комплекта', exact: true })).toBeEnabled();
  const after = await apartment(page);
  expect(after.paused).not.toBe(true);
  expect(after.version).toBe(row.version);
});

async function tick(scope, name) {
  const box = scope.getByRole('checkbox', { name, exact: true });
  await expect(box).toBeEnabled();
  await scope.locator('label').filter({ hasText: name }).first().click();
  await expect(box).toBeChecked();
}

async function passFinalChecks(page, dialog) {
  const count = item(dialog, 'final_count');
  await count.getByRole('spinbutton', { name: 'Физических на стенде' }).fill('3');
  await count.getByRole('spinbutton', { name: 'Физических на стенде' }).blur();
  await expect(count.getByRole('button', { name: 'Подтвердить', exact: true })).toBeEnabled();
  await count.getByRole('button', { name: 'Подтвердить', exact: true }).click();
  const online = item(dialog, 'final_online_0');
  await expect(online.getByRole('checkbox', { name: 'Сценарий сработал' })).toBeDisabled();
  await online.getByRole('button', { name: 'Запустить', exact: true }).click();
  await expect(online).toContainText('Подтвердите результат на стенде');
  await tick(online, 'Сценарий сработал');
  await tick(item(dialog, 'final_router_off'), 'Интернет отключён');
  // 18.12: перезапуск питания стенда после отключения интернета.
  await tick(item(dialog, 'final_power_cycle'), 'Питание перезапущено, устройства включились');
  await tick(item(dialog, 'final_offline_1'), 'Сценарий сработал');
  const restore = item(dialog, 'final_restore');
  await restore.getByRole('button', { name: 'Подтвердить', exact: true }).click();
  await expect(restore.getByRole('button', { name: '✓ Подтверждено' })).toBeVisible();
  // Последнее подтверждение человека: этап закрывается сразу, строка уходит с экрана.
  const last = item(dialog, 'final_engineer_x1');
  await expect(last.getByRole('checkbox', { name: 'Проверка выполнена' })).toBeEnabled();
  await last.locator('label').filter({ hasText: 'Проверка выполнена' }).click();
}

const tab = (dialog, name) =>
  dialog.getByRole('tablist', { name: 'Этапы наладки' }).getByRole('tab', { name, exact: true });

test('положительный путь: итоговые проверки → упаковка → пломба, после перезагрузки всё на месте', async ({
  page,
}) => {
  const dialog = await open(page);
  await expect(tab(dialog, 'Проверка комплекта')).toHaveAttribute('aria-selected', 'true');
  await passFinalChecks(page, dialog);
  // Последнее подтверждение человека завершает этап автоматически; переход только по правилам.
  await expect(tab(dialog, 'Упаковка')).toHaveAttribute('aria-selected', 'true');
  let row = await apartment(page);
  expect(row.phase).toBe('packing');
  expect(row.finishHistory.map((h) => h.to)).toEqual(['packing']);
  const left = dialog.getByRole('region', { name: 'Перенос со стенда и вложения' });
  const right = dialog.getByRole('region', { name: 'Пломба комплекта' });
  // Без фото перенос подтвердить нельзя.
  await expect(left.getByRole('checkbox', { name: /Комплект перенесён в коробку/ })).toBeDisabled();
  for (const code of ['H1', 'S1', 'Ws1']) {
    await left
      .getByLabel(new RegExp('^Выбрать фото: ' + code + ' '))
      .setInputFiles(image(code + '.png'));
    await expect(left.getByRole('img', { name: new RegExp('^Фото: ' + code + ' ') })).toBeVisible();
  }
  await tick(left, 'Комплект перенесён в коробку, на стенде ничего не осталось');
  const doc = page.waitForEvent('download');
  await left.getByRole('button', { name: 'Сформировать PDF', exact: true }).click();
  expect((await doc).suggestedFilename()).toBe('KIT-201-document.pdf');
  await tick(left, 'Схема, состав и инструкции для этой квартиры вложены');
  await left.getByLabel(/^Выбрать фото: Открытая коробка/).setInputFiles(image('box.png'));
  await tick(left, 'Коробка закрыта и готова к опломбированию');
  await expect(right.getByRole('checkbox', { name: /Пломба распечатана/ })).toBeDisabled();
  const seal = page.waitForEvent('download');
  await right.getByRole('button', { name: 'Скачать PDF', exact: true }).click();
  expect((await seal).suggestedFilename()).toBe('KIT-201-seal.pdf');
  await tick(right, 'Пломба распечатана, адрес и код читаются');
  await tick(right, 'Пломба физически наклеена на коробку');
  row = await apartment(page);
  expect(row.sealed).not.toBe(true);
  await right
    .getByLabel(/^Выбрать фото: Коробка с наклеенной пломбой/)
    .setInputFiles(image('sealed.png'));
  await expect.poll(async () => (await apartment(page)).sealed).toBe(true);
  row = await apartment(page);
  expect(row.phase).toBe(null);
  expect(row.finishHistory.map((h) => h.to)).toEqual(['packing', 'sealed']);
  // Фото — только ссылки; бинарь не в состоянии квартиры и не в шаблоне.
  const stored = await raw(page);
  expect(stored).not.toContain('data:image');
  expect(row.packing.photos.devices.S1.ref).toMatch(/^photo-/);
  expect(JSON.stringify(row.snapshot)).not.toContain('photo-');
  // Перезагрузка: состояние и фото читаются через API, ничего не пересчитывается в браузере.
  await page.reload();
  await expect(page.getByRole('region', { name: /^Квартира / })).toBeVisible();
  expect(await raw(page)).toBe(stored);
  await expect(page.locator('.role').getByRole('combobox')).toHaveValue('Наладчик');
  const again = await settledDrawer(page);
  await expect(tab(again, 'Упаковка')).toHaveAttribute('aria-selected', 'true');
  const right2 = again.getByRole('region', { name: 'Пломба комплекта' });
  await expect(
    right2.getByRole('img', { name: /^Фото: Коробка с наклеенной пломбой/ }),
  ).toBeVisible();
  await expect(
    right2.getByRole('checkbox', { name: 'Пломба физически наклеена на коробку' }),
  ).toBeDisabled();
  expect(await raw(page)).toBe(stored);
});

test('негатив: поддельные deviceChecks {done:true} не открывают упаковку и пломбу', async ({
  page,
}) => {
  // Защитный класс: записи устройств не от сервера UC-08 позиции не засчитывают.
  const fake = finishDemoState();
  fake.rows.find((r) => r.id === 'a3').deviceChecks = { S1: { done: true }, Ws1: { done: true } };
  const dialog = await open(page, Promise.resolve(fake));
  await passFinalChecks(page, dialog);
  await expect(dialog).toContainText('Завершите назначение, маркировку и проверку каждой позиции');
  await expect(tab(dialog, 'Проверка комплекта')).toHaveAttribute('aria-selected', 'true');
  const row = await apartment(page);
  expect(row.phase).toBe('tests');
  expect(row.finishHistory).toBeUndefined();
  expect(row.sealed).not.toBe(true);
});

test('негатив: «Не соответствует» блокирует этап и пломбирование, повтор возвращает строку', async ({
  page,
}) => {
  const dialog = await open(page);
  const online = item(dialog, 'final_online_0');
  await item(dialog, 'final_count')
    .getByRole('spinbutton', { name: 'Физических на стенде' })
    .fill('3');
  await item(dialog, 'final_count')
    .getByRole('spinbutton', { name: 'Физических на стенде' })
    .blur();
  await item(dialog, 'final_count')
    .getByRole('button', { name: 'Подтвердить', exact: true })
    .click();
  await online.getByRole('button', { name: 'Не соответствует', exact: true }).click();
  const negative = dialog.getByRole('region', { name: 'Несоответствие', exact: true });
  await negative.getByRole('textbox', { name: 'Фактический результат' }).fill('Свет не выключился');
  await negative.getByRole('button', { name: 'Зафиксировать', exact: true }).click();
  await expect(online).toContainText('Не пройдена');
  let row = await apartment(page);
  expect(Object.keys(row.finalChecks.results.failures)).toEqual(['final_online_0']);
  expect(row.phase).toBe('tests');
  // Последующие строки нельзя подтвердить, пока есть несоответствие.
  await expect(online.getByRole('button', { name: 'Запустить', exact: true })).toBeDisabled();
  await expect(
    item(dialog, 'final_router_off').getByRole('checkbox', { name: 'Интернет отключён' }),
  ).toBeDisabled();
  // Упаковка и пломба недоступны: вкладка только для просмотра, команд пломбы нет.
  await tab(dialog, 'Упаковка').click();
  await expect(dialog.getByRole('tabpanel')).toContainText('Этап еще недоступен');
  await expect(dialog.getByRole('checkbox', { name: /Пломба физически наклеена/ })).toBeDisabled();
  await tab(dialog, 'Проверка комплекта').click();
  await online.getByRole('button', { name: 'Не соответствует', exact: true }).click();
  await negative
    .getByRole('button', { name: 'Причина устранена — повторить', exact: true })
    .click();
  await expect(online).not.toContainText('Не пройдена');
  row = await apartment(page);
  expect(row.finalChecks.results.failures || {}).toEqual({});
  expect(row.sealed).not.toBe(true);
  expect(row.finishJournal.map((j) => j.key)).toContain('final_online_0failed');
});

test('отмена и пауза не меняют данных; на паузе подтверждения недоступны', async ({ page }) => {
  const dialog = await open(page);
  const before = await raw(page);
  const online = item(dialog, 'final_online_0');
  await item(dialog, 'final_count')
    .getByRole('button', { name: 'Не соответствует', exact: true })
    .click();
  const negative = dialog.getByRole('region', { name: 'Несоответствие', exact: true });
  await negative.getByRole('textbox', { name: 'Фактический результат' }).fill('Черновик');
  await negative.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(negative).toHaveCount(0);
  expect(await raw(page)).toBe(before);
  const controls = dialog.getByRole('group', { name: 'Управление сборкой', exact: true });
  await controls.getByRole('button', { name: 'Приостановить', exact: true }).click();
  await controls.getByRole('button', { name: 'Отменить действие', exact: true }).click();
  expect(await raw(page)).toBe(before);
  await controls.getByRole('button', { name: 'Приостановить', exact: true }).click();
  await pickSelect(controls, 'Причина паузы', 'Нет оборудования');
  await controls.getByRole('button', { name: 'Подтвердить действие', exact: true }).click();
  await expect(
    controls.getByRole('button', { name: 'Продолжить работу', exact: true }),
  ).toBeVisible();
  const paused = await raw(page);
  const row = JSON.parse(paused).rows.find((r) => r.id === 'a3');
  expect(row.kitStatus).toBe('K4');
  expect(row).not.toHaveProperty('paused');
  expect(row.finalChecks).toBeUndefined();
  await expect(
    item(dialog, 'final_count').getByRole('spinbutton', { name: 'Физических на стенде' }),
  ).toBeDisabled();
  await expect(online.getByRole('button', { name: 'Запустить', exact: true })).toBeDisabled();
  await expect(
    item(dialog, 'final_count').getByRole('button', { name: 'Не соответствует', exact: true }),
  ).toBeDisabled();
  expect(await raw(page)).toBe(paused);
});

test('совмещённый аккаунт РП + наладчик работает в финише без переключения роли', async ({
  page,
}) => {
  // Устройства пройдены наладчиком w1 (сид), затем квартира у совмещённого аккаунта rp2.
  const state = await seed();
  state.rows.find((r) => r.id === 'a3').worker = 'rp2';
  await page.addInitScript(
    ({ key, value }) => {
      if (!sessionStorage.getItem('finish-seeded')) {
        localStorage.setItem(key, JSON.stringify(value));
        sessionStorage.setItem('finish-seeded', '1');
      }
    },
    { key: KEY, value: state },
  );
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Обновить данные', exact: true })).toBeEnabled();
  await page.locator('.role').getByRole('combobox').click();
  await page
    .getByRole('tree')
    .getByText(/РП и наладчик Демо/)
    .click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill('201');
  await page.getByRole('button', { name: 'Открыть', exact: true }).click();
  const dialog = await settledDrawer(page);
  const count = item(dialog, 'final_count');
  await count.getByRole('spinbutton', { name: 'Физических на стенде' }).fill('3');
  await count.getByRole('spinbutton', { name: 'Физических на стенде' }).blur();
  await count.getByRole('button', { name: 'Подтвердить', exact: true }).click();
  await expect(count.getByRole('button', { name: /Подтверждено/ })).toBeVisible();
  const saved = await apartment(page);
  expect(saved.finalChecks.results.finalCount).toBe('3');
  expect(saved.finishJournal.at(-1).by).toBe('rp2');
});
