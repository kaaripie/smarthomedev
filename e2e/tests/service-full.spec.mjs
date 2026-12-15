import { unpackStoredKitState } from '../../frontend/src/api/kit-lifecycle.ts';
import { test, expect } from '@playwright/test';
import { pickSelect } from '../helpers/select.mjs';
import { settledDrawer } from '../helpers/drawer.mjs';

// UC-17/UC-18/UC-19 сквозной путь в основном приложении, без сида и без смены phase/фактов:
// новая квартира проходит весь мастер (как assembly-wizard.spec: UC-02→05→06→07→08→09→10),
// человек подтверждает отгрузку (UC-17), менеджер выдаёт приглашение (UC-19), РП застройщика
// передаёт в сервис, РП интегратора подтверждает и назначает наладчика (UC-18); смена исполнителя
// делает старую вкладку недействительной; назначенный наладчик начинает работу, безопасно
// приостанавливает и возобновляет, завершает с причиной по фактическим проверкам мастера;
// заявка уходит в историю, ранее выданное приглашение снова действует (NP-20 → NP-30).
// Действия УД/Салют в демо явно эмулируются кнопками прототипа; реальный УД не заявляется.
const KEY = 'smarthome-sdds-registry-v1';
const NUMBER = '803';
const raw = (page) => page.evaluate((key) => localStorage.getItem(key), KEY);
const apartment = async (page) =>
  unpackStoredKitState(JSON.parse(await raw(page))).rows.find((r) => r.number === NUMBER);
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function actor(page, label) {
  const pick = page.locator('.role').getByRole('combobox');
  if ((await pick.inputValue()) !== label) {
    await pick.click();
    await page.getByRole('tree').getByText(label, { exact: true }).click();
  }
  await expect(pick).toHaveValue(label);
  await expect(button(page, 'Обновить данные')).toBeEnabled();
}
const row = (page, number) =>
  page
    .getByRole('region', { name: 'Реестр квартир', exact: true })
    .getByRole('row')
    .filter({ has: page.getByText(number, { exact: true }) });
async function find(page, number) {
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(number);
  await expect(row(page, number)).toHaveCount(1);
}
async function assign(page, number, kind, option) {
  await find(page, number);
  const box = row(page, number).getByRole('checkbox', { name: `Выбрать квартиру ${number}` });
  if (!(await box.isChecked())) {
    await box.focus();
    await box.press('Space');
  }
  await expect(box).toBeChecked();
  await button(page, `Назначить ${kind}`).click();
  const preview = page.getByRole('region', { name: 'Подтверждение назначения', exact: true });
  await preview.getByRole('combobox').click();
  await page.getByRole('tree').getByText(option, { exact: true }).click();
  await button(preview, 'Подтвердить назначение').click();
  await expect(preview).toHaveCount(0);
}
async function tick(scope, name) {
  const box = scope.getByRole('checkbox', { name, exact: true });
  if (!(await box.isChecked())) await scope.locator('label').filter({ hasText: name }).click();
  await expect(box).toBeChecked();
}

async function startNewApartment(page, number, template, editParams = false) {
  await page.goto('/');
  await actor(page, 'Инженер');
  await button(page, 'Добавить квартиру').click();
  const add = page.getByRole('dialog', { name: 'Добавить квартиру' });
  await add.getByRole('textbox', { name: 'Квартира', exact: true }).fill(number);
  await add.getByRole('spinbutton', { name: 'Этаж', exact: true }).fill('7');
  await button(add, 'Добавить квартиру').click();
  await expect(add).toHaveCount(0);
  if (editParams) {
    await find(page, number);
    await button(row(page, number), 'Открыть').click();
    const card = await settledDrawer(page);
    await button(card, 'Параметры квартиры').click();
    const form = page.getByRole('dialog', { name: 'Параметры квартиры ' + number, exact: true });
    await form.getByRole('spinbutton', { name: 'Этаж', exact: true }).fill('8');
    await form.getByRole('spinbutton', { name: 'Секция', exact: true }).fill('2');
    await button(form, 'Сохранить').click();
    await expect(form).toHaveCount(0);
    await expect.poll(async () => (await apartment(page)).floor).toBe(8);
    await page.reload();
    const reopened = await settledDrawer(page);
    await button(reopened, 'Параметры квартиры').click();
    await expect(form.getByRole('spinbutton', { name: 'Этаж', exact: true })).toHaveValue('8');
    await button(form, 'Закрыть').click();
    await closeCard(reopened);
  }
  await assign(page, number, 'шаблон', template);
  await actor(page, 'РП интегратора');
  await assign(page, number, 'наладчика', 'Наладчик 2');
  await actor(page, 'Наладчик 2 · Наладчик');
  await find(page, number);
  await button(row(page, number), 'Открыть').click();
  const drawer = page.getByRole('region', { name: `Квартира ${number}`, exact: true });
  const prep = drawer.getByRole('region', { name: 'Подготовка к сборке', exact: true });
  for (const name of await prep
    .getByRole('checkbox')
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-label'))))
    await tick(prep, name);
  await button(prep, 'Начать работу').click();
  await button(prep, 'Подтвердить начало сборки').click();
  await expect(page.getByRole('status').filter({ hasText: 'Сборка начата.' })).toBeVisible();
  await expect(
    drawer.getByRole('tab', { name: 'Головные устройства', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  return drawer;
}

async function openCard(page) {
  await expect(button(page, 'Обновить данные')).toBeEnabled();
  await actor(page, 'Наладчик 2 · Наладчик');
  await find(page, NUMBER);
  await button(row(page, NUMBER), 'Открыть').click();
  return settledDrawer(page);
}

async function bindSpeaker(page, drawer, code, { last }) {
  const sn = `SN-BOX-${NUMBER}-${code}`;
  const head = drawer.getByRole('region', { name: `Головная позиция ${code}`, exact: true });
  const search = head.getByRole('region', { name: `Поиск устройства ${code}`, exact: true });
  await button(search.locator('[data-speaker-stage="1"]'), 'Готово').click();
  await search.getByRole('textbox', { name: 'Серийный номер колонки' }).fill(sn);
  await search.locator('[data-speaker-stage="2"]').getByRole('button', { name: 'Готово' }).click();
  await button(search, 'эмулировать успешную привязку').click();
  await expect(search).toContainText(`S/N: ${sn}`);
  await verifySpeaker(drawer, code, last);
}

async function verifySpeaker(drawer, code, last) {
  const head = drawer.getByRole('region', { name: `Головная позиция ${code}`, exact: true });
  await head.getByRole('checkbox', { name: 'Совпадают', exact: true }).press('Space');
  await button(
    drawer.getByRole('region', { name: 'Подтверждение рабочего действия' }),
    'Подтвердить действие',
  ).click();
  const marking = head.getByRole('region', { name: `Маркировка ${code}`, exact: true });
  await tick(marking, 'Напечатаны');
  await tick(marking, 'Наклеена на устройство');
  await expect(button(marking, 'Подтвердить маркировку')).toHaveCount(0);
  await marking.getByRole('checkbox', { name: 'Наклеена на слот', exact: true }).press('Space');
  if (!last) return;
  await expect(drawer.getByRole('tab', { name: 'Устройства', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
}

async function select(dialog, code) {
  // У многоканального прибора узел дерева на каждый канал (flowTree v8.12): берём первый.
  await dialog
    .getByRole('complementary', { name: 'Комнаты и устройства' })
    .getByRole('button', { name: new RegExp(`^${code} · `) })
    .first()
    .click();
  return dialog.getByRole('region', { name: `Позиция ${code}`, exact: true });
}

async function bind(dialog, card) {
  await card.getByRole('button', { name: 'Запустить поиск', exact: true }).click();
  await card
    .getByRole('button', { name: 'Эмулировать нахождение устройства', exact: true })
    .click();
  await expect(card.getByRole('group', { name: 'Найденное устройство' })).toBeVisible();
}

async function applySettings(card) {
  await card.getByRole('button', { name: 'Применить настройки к устройству', exact: true }).click();
  await expect(card).toContainText('Настройки применяются на устройстве.');
  await expect(card).toContainText('Настройки применены ·', { timeout: 10000 });
}

const box = (scope, name) => scope.getByRole('checkbox', { name, exact: true });
// SDDS Checkbox прячет input: кликаем подпись, как в assembly-start.spec.mjs.
async function tickDev(scope, name, { last = false } = {}) {
  const input = box(scope, name);
  await expect(input).toBeEnabled();
  const was = await input.isChecked();
  await scope
    .locator('label')
    .filter({ hasText: new RegExp(`^${name}$`) })
    .click();
  // Последняя отметка общей маркировки заменяет блок итогом «Маркировка выполнена…».
  if (!last) await expect(input).toBeChecked({ checked: !was });
}

async function label(dialog, card, code, { last = false } = {}) {
  await card.getByRole('button', { name: 'Напечатать наклейки', exact: true }).click();
  const confirm = dialog.getByRole('region', { name: `Маркировка ${code}`, exact: true });
  await expect(confirm).toContainText('На устройство');
  await expect(confirm).toContainText('На слот коробки');
  // Печать наклеек: диалог браузера в тесте не открываем, считаем вызовы. Документ наклеек —
  // sandbox без скриптов, поэтому print подменяется из родительской страницы.
  await card.page().evaluate((title) => {
    const frame = document.querySelector(`iframe[title="${title}"]`);
    frame.contentWindow.print = () => {
      window.__printed = (window.__printed || 0) + 1;
    };
  }, `Наклейки ${code}`);
  await confirm.getByRole('button', { name: 'Напечатать наклейки', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await tickDev(card, 'Напечатаны');
  await expect(card).toContainText('Наклейте одинаковый код на прибор и его слот.');
  await tickDev(card, 'Наклеена на устройство');
  await tickDev(card, 'Наклеена на слот', { last });
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const image = (name) => ({ name, mimeType: 'image/png', buffer: PNG });
async function packTick(scope, name) {
  const input = scope.getByRole('checkbox', { name, exact: true });
  await expect(input).toBeEnabled();
  await scope.locator('label').filter({ hasText: name }).first().click();
  await expect(input).toBeChecked();
}
const stageTab = (dialog, name) =>
  dialog.getByRole('tablist', { name: 'Этапы наладки' }).getByRole('tab', { name, exact: true });

// Итоговые проверки строго по порядку эталона: каждая строка — действие человека.
async function passFinalChecks(dialog, physical) {
  const keys = await dialog
    .locator('[data-final]')
    .evaluateAll((items) => items.map((el) => el.getAttribute('data-final')));
  expect(keys[0]).toBe('final_count');
  for (const [i, key] of keys.entries()) {
    const row = dialog.locator(`[data-final="${key}"]`);
    const last = i === keys.length - 1;
    const check = async (name) => {
      const input = row.getByRole('checkbox', { name, exact: true });
      await expect(input).toBeEnabled();
      await row.locator('label').filter({ hasText: name }).first().click();
      if (!last) await expect(input).toBeChecked();
    };
    if (key === 'final_count') {
      const field = row.getByRole('spinbutton', { name: 'Физических на стенде' });
      await field.fill(String(physical));
      await field.blur();
      await row.getByRole('button', { name: 'Подтвердить', exact: true }).click();
    } else if (key.startsWith('final_online_')) {
      await expect(row.getByRole('checkbox', { name: 'Сценарий сработал' })).toBeDisabled();
      await row.getByRole('button', { name: 'Запустить', exact: true }).click();
      await expect(row).toContainText('Подтвердите результат на стенде');
      await check('Сценарий сработал');
    } else if (key === 'final_router_off') await check('Интернет отключён');
    else if (key.startsWith('final_offline_')) await check('Сценарий сработал');
    else if (key === 'final_restore') {
      await row.getByRole('button', { name: 'Подтвердить', exact: true }).click();
      if (!last) await expect(row.getByRole('button', { name: '✓ Подтверждено' })).toBeVisible();
    } else if (key.startsWith('final_engineer_')) await check('Проверка выполнена');
    else throw new Error('Неизвестная строка итоговых проверок: ' + key);
  }
}

// Явный предел действия: отсутствующий контрол падает за 20 с, а не за весь бюджет теста;
// долгие операции ждутся явными expect с собственными таймаутами.
// Навигационный токен приглашения — секрет: не попадает в trace, снимки и тексты ошибок
// (как в resident.spec): trace/screenshot/video off, маска полей ссылки/QR, сравнение через boolean.
test.use({ actionTimeout: 20000, trace: 'off', screenshot: 'off', video: 'off' });
const SECRET_SHAPES = [
  'input[aria-label="Навигационная ссылка"]',
  'textarea[aria-label="Текст приглашения"]',
  '.invite-image',
  '.resident-qr',
  '.resident-url',
  '.resident-link-button',
].join(', ');
const shot = (page, path) =>
  page.screenshot({ path, fullPage: true, mask: [page.locator(SECRET_SHAPES)] });
const redact = (text) => String(text ?? '').replace(/[A-Za-z0-9_-]{24,}/g, '<redacted>');

const toast = (page, text) =>
  expect(page.locator('.shipments-toast').filter({ hasText: text })).toBeVisible();
const modal = (page, name) => page.getByRole('dialog', { name, exact: true });
const banner = (card) => card.getByRole('status', { name: 'Сервис' });
const residentState = (page, state) =>
  expect(page.locator('.resident-card')).toHaveAttribute('data-state', state);
const revision = async (page) => unpackStoredKitState(JSON.parse(await raw(page))).revision;
const services = async (page) => unpackStoredKitState(JSON.parse(await raw(page))).services || [];

async function openApartment(page, label) {
  await actor(page, label);
  await page.getByRole('tab', { name: /^Все \(/ }).click();
  await find(page, NUMBER);
  await button(row(page, NUMBER), 'Открыть').click();
  const card = await settledDrawer(page);
  await expect(
    card.getByRole('heading', { name: `Квартира ${NUMBER}`, exact: true }),
  ).toBeVisible();
  return card;
}
const closeCard = (card) => button(card, 'Вернуться в реестр').click();

async function packAndSeal(page, dialog, codes, previous) {
  const left = dialog.getByRole('region', { name: 'Перенос со стенда и вложения' });
  const right = dialog.getByRole('region', { name: 'Пломба комплекта' });
  for (const code of codes) {
    await left
      .getByLabel(new RegExp('^Выбрать фото: ' + code + ' '))
      .setInputFiles(image(code + '.png'));
    await expect(left.getByRole('img', { name: new RegExp('^Фото: ' + code + ' ') })).toBeVisible();
  }
  await packTick(left, 'Комплект перенесён в коробку, на стенде ничего не осталось');
  const doc = page.waitForEvent('download');
  await left.getByRole('button', { name: 'Сформировать PDF', exact: true }).click();
  expect((await doc).suggestedFilename()).toBe('KIT-803-document.pdf');
  await packTick(left, 'Схема, состав и инструкции для этой квартиры вложены');
  await left.getByLabel(/^Выбрать фото: Открытая коробка/).setInputFiles(image('box.png'));
  await packTick(left, 'Коробка закрыта и готова к опломбированию');
  const seal = page.waitForEvent('download');
  await right.getByRole('button', { name: 'Скачать PDF', exact: true }).click();
  expect((await seal).suggestedFilename()).toBe('KIT-803-seal.pdf');
  await packTick(right, 'Пломба распечатана, адрес и код читаются');
  await packTick(right, 'Пломба физически наклеена на коробку');
  expect((await apartment(page)).sealed).not.toBe(true);
  if (previous) expect((await apartment(page)).readySnapshot).toEqual(previous);
  await right
    .getByLabel(/^Выбрать фото: Коробка с наклеенной пломбой/)
    .setInputFiles(image('sealed.png'));
  await expect.poll(async () => (await apartment(page)).sealed).toBe(true);
}

async function assembleAndSeal(page, editParams = false) {
  // Мастер — дословно путь assembly-wizard.spec (da30b83) для квартиры 803.
  const dialog = await startNewApartment(page, NUMBER, 'Однокомнатная · v2', editParams);
  expect((await apartment(page)).assemblyStart.headPlan.source).toBe('v8.12-system-minimum');
  // Головные — по снимку квартиры; контрольный шаблон пути содержит только колонки (хаб — head-binding.spec).
  const heads = (await apartment(page)).snapshot.positions.filter((p) =>
    p.type.startsWith('head-'),
  );
  expect(heads.length).toBeGreaterThan(0);
  expect(heads.every((h) => h.type.startsWith('head-speaker'))).toBe(true);
  for (const [i, h] of heads.entries())
    await bindSpeaker(page, dialog, h.code, { last: i === heads.length - 1 });
  const start = await apartment(page);
  expect(start.phase).toBe('devices');
  for (const h of heads) {
    expect(start.headBindings[h.code]).toMatchObject({
      status: 'confirmed',
      sn: `SN-BOX-${NUMBER}-${h.code}`,
    });
    expect(start.bound[h.code]).toBe(start.headBindings[h.code].deviceId);
  }
  expect(start.deviceChecks ?? {}).toEqual({});

  await verifyDevices(dialog, start, true);
  expect(await page.evaluate(() => window.__printed)).toBe(
    start.snapshot.positions.filter((p) => !p.type.startsWith('head-')).length,
  );
  await expect(
    dialog.getByRole('tab', { name: 'Проверка комплекта', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(stageTab(dialog, 'Проверка комплекта')).toHaveAttribute('aria-selected', 'true');
  let row = await apartment(page);
  expect(row.phase).toBe('tests');
  expect(row.deviceStageHistory.at(-1)).toMatchObject({
    from: 'devices',
    to: 'tests',
    actorId: start.worker,
  });

  const codes = row.snapshot.positions.map((p) => p.code);
  await passFinalChecks(dialog, codes.length);
  await expect(stageTab(dialog, 'Упаковка')).toHaveAttribute('aria-selected', 'true');
  row = await apartment(page);
  expect(row.phase).toBe('packing');
  expect(row.finishHistory.map((h) => h.to)).toEqual(['packing']);

  await packAndSeal(page, dialog, codes);
  row = await apartment(page);
  expect(row.finishHistory.map((h) => h.to)).toEqual(['packing', 'sealed']);
  expect(row.readySnapshot.rowId).toBe(start.id);
  const stored = await raw(page);
  expect(stored).not.toContain('data:image');
  await closeCard(dialog);
  return row;
}

async function verifyDevices(dialog, start, needsBinding) {
  // Конечные устройства — по снимку этой квартиры (данные шаблона не захардкожены):
  // многоканальный — каждый канал отдельным узлом дерева; одна пара наклеек на прибор.
  const esc = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tree = dialog.getByRole('complementary', { name: 'Комнаты и устройства' });
  const devices = start.snapshot.positions.filter((p) => !p.type.startsWith('head-'));
  expect(devices.length).toBeGreaterThan(0);
  for (const [i, p] of devices.entries()) {
    const card = await select(dialog, p.code);
    if (needsBinding) await bind(dialog, card);
    const apply = card.getByRole('button', {
      name: 'Применить настройки к устройству',
      exact: true,
    });
    if (await apply.count()) await applySettings(card);
    const channels = Array.isArray(p.channels) && p.channels.length > 1 ? p.channels : null;
    if (channels) {
      for (const ch of channels) {
        await tree
          .getByRole('button', { name: new RegExp(`^${esc(p.code)} · ${esc(ch.name)}`) })
          .click();
        const panel = card.getByRole('region', { name: `Канал ${ch.name}`, exact: true });
        await expect(panel).toContainText('Наблюдайте только выбранную клавишу/канал.');
        await panel.getByRole('button', { name: 'Включить', exact: true }).click();
        await expect(panel).toContainText('Включено');
        await panel.getByRole('button', { name: 'Выключить', exact: true }).click();
        await expect(panel).toContainText('Выключено');
        await tickDev(panel, 'Реакция на включение и выключение верная');
        await tickDev(panel, 'Источник события и канал совпадают');
      }
    } else {
      const on = card.getByRole('button', { name: 'Включить', exact: true });
      if (await on.count()) {
        await on.click();
        await expect(card).toContainText('Включено');
      }
      await tickDev(card, 'Проверено');
    }
    const last = i === devices.length - 1;
    await label(dialog, card, p.code, { last: last || Boolean(channels) });
    if (!last) await expect(card).toContainText('Позиция завершена ·');
  }
}

async function ship(page) {
  await actor(page, 'РП интегратора');
  await page.getByRole('link', { name: 'Отгрузки', exact: true }).click();
  const section = page.getByRole('region', { name: 'Отгрузки', exact: true });
  await expect(section).toContainText(NUMBER);
  const pick = section.getByRole('checkbox', { name: `Выбрать комплект квартиры ${NUMBER}` });
  // Чекбокс SDDS без подписи (aria-label): выбор с клавиатуры, как assign() мастера.
  await pick.focus();
  await pick.press('Space');
  await expect(pick).toBeChecked();
  await button(section, 'Оформить отгрузку').click();
  await page
    .getByRole('textbox', { name: 'Основание передачи', exact: true })
    .fill(`Акт приёма-передачи ${NUMBER}`);
  await button(page, 'Проверить список').click();
  // Шаг 2 мастера: модалка «Подтвердить список комплектов» (id есть только у заголовка).
  const confirm = page.getByRole('dialog', { name: 'Подтвердить список комплектов', exact: true });
  await expect(
    confirm.getByRole('table', { name: 'Передаваемые комплекты', exact: true }),
  ).toContainText(`${NUMBER}`);
  // Факт отгрузки подтверждает человек: до «Подтвердить передачу» ничего не записано.
  expect((await apartment(page)).shipped).not.toBe(true);
  await button(page, 'Подтвердить передачу').click();
  await expect.poll(async () => (await apartment(page)).shipped).toBe(true);
  await page.getByRole('link', { name: 'Квартиры', exact: true }).click();
}

for (const [title, replace] of [
  [
    'отгрузка → приглашение → сервис: передать, решить, назначить, смена исполнителя, начать, пауза/возобновление, завершить → история → приглашение снова действует',
    false,
  ],
  ['сервис: замена Ws1 с новой привязкой и техническими проверками без повторной упаковки', true],
]) {
  test(title, async ({ page, context }, info) => {
    try {
      await scenario(page, context, info, replace);
    } catch (error) {
      const clean = new Error(redact(error?.message));
      clean.stack = redact(error?.stack);
      throw clean;
    }
  });
}

test('квартира из главной: параметры сохраняются; возврат до отгрузки требует новой коробки и пломбы', async ({
  page,
}, info) => {
  test.setTimeout(180000);
  const sealed = await assembleAndSeal(page, true);
  expect(sealed.floor).toBe(8);
  const old = sealed.readySnapshot;
  const initial = await openApartment(page, 'Наладчик 2 · Наладчик');
  await expect(button(initial, 'Перевести в доработку')).toHaveCount(0);
  await closeCard(initial);
  const rp = await openApartment(page, 'РП интегратора');
  await button(rp, 'Перевести в доработку').click();
  await expect(button(rp, 'Подтвердить перевод')).toBeDisabled();
  // Основание обязательно: строка из пробелов – тоже пустое основание.
  await rp.getByLabel('Основание возврата').fill('   ');
  await expect(button(rp, 'Подтвердить перевод')).toBeDisabled();
  await rp.getByLabel('Основание возврата').fill('Учебная повторная упаковка');
  await button(rp, 'Подтвердить перевод').click();
  await expect(rp.getByRole('region', { name: 'Доработка' })).toContainText(
    'Доработка · назначена',
  );
  expect((await apartment(page)).packing).toEqual(sealed.packing);
  expect((await apartment(page)).readySnapshot).toEqual(old);
  await closeCard(rp);
  await find(page, NUMBER);
  const selectRow = page.getByRole('checkbox', { name: 'Выбрать квартиру ' + NUMBER, exact: true });
  await selectRow.focus();
  await selectRow.press('Space');
  await button(page, 'Подготовить передачу застройщику').click();
  const blocked = page.getByRole('region', { name: 'Подготовить передачу' });
  await expect(blocked).toContainText('Доступно: 0');
  await expect(blocked).toContainText('доработке');
  await button(blocked, 'Отмена').click();
  const tech = await openApartment(page, 'Наладчик 2 · Наладчик');
  await button(tech, 'Начать доработку').click();
  await tech.getByLabel('Список выполненных работ').fill('Проверены устройства и размещение');
  await tech.getByRole('checkbox', { name: 'Сервисные', exact: true }).press('Space');
  await expect(tech.getByRole('checkbox', { name: 'Сервисные', exact: true })).toBeChecked();
  await button(tech, 'Сохранить объём работ').click();
  await expect
    .poll(async () => (await apartment(page)).returnToWork.workList)
    .toBe('Проверены устройства и размещение');
  await stageTab(tech, 'Головные устройства').click();
  const head = tech.getByRole('region', { name: 'Головная позиция H1', exact: true });
  await button(head, 'Заменить устройство').click();
  const confirmHead = page.getByRole('dialog', { name: 'Заменить устройство H1?', exact: true });
  await expect(button(confirmHead, 'Вернуть и начать заново')).toBeEnabled();
  await button(confirmHead, 'Отмена').click();
  await stageTab(tech, 'Устройства').click();
  const sensor = await select(tech, 'Ws1');
  await button(sensor, 'Заменить устройство').click();
  const confirmDevice = page.getByRole('dialog', { name: 'Заменить устройство Ws1?', exact: true });
  await expect(button(confirmDevice, 'Отключить устройство')).toBeEnabled();
  await button(confirmDevice, 'Отмена').click();
  expect((await apartment(page)).bound).toEqual(sealed.bound);
  await stageTab(tech, 'Проверка комплекта').click();
  await passFinalChecks(tech, sealed.snapshot.positions.length);
  await packTick(tech, 'Взята новая коробка; прежняя коробка и пломба выведены из использования');
  await packAndSeal(
    page,
    tech,
    sealed.snapshot.positions.map((p) => p.code),
    old,
  );
  await expect.poll(async () => (await apartment(page)).returnToWork?.status).toBe('Завершён');
  const done = await apartment(page);
  expect(done.readySnapshot.at).not.toBe(old.at);
  expect(done.returnHistory.at(-1).previousReadyAt).toBe(old.at);
  await shot(page, info.outputPath('return-new-ready.png'));
  await closeCard(tech);
  await ship(page);
  expect((await apartment(page)).shipped).toBe(true);
});

test('UC12: новая квартира, обновление версии, повторная наладка, новая пломба и отгрузка', async ({
  page,
}, info) => {
  test.setTimeout(240000);
  const sealed = await assembleAndSeal(page);
  const rp = await openApartment(page, 'РП интегратора');
  await button(rp, 'Перевести в доработку').click();
  await rp.getByLabel('Основание возврата').fill('Изменить размещение комплекта');
  await button(rp, 'Подтвердить перевод').click();
  await expect(rp.getByRole('region', { name: 'Доработка' })).toContainText(
    'Доработка · назначена',
  );
  await closeCard(rp);
  await actor(page, 'Инженер');
  await page.goto('/#/objects/o1/templates/t1');
  await button(page, 'Новая версия шаблона').click();
  await button(page, '＋ Комната').click();
  const modal = page.getByRole('dialog');
  await modal.getByRole('textbox').first().fill('Гардеробная');
  await button(modal, 'Добавить').click();
  await button(page, 'Опубликовать').click();
  await modal.getByRole('textbox').fill('Изменено размещение комплекта');
  await button(modal, 'Опубликовать').click();
  await expect(page.getByText('v3 · Опубликованная версия')).toBeVisible();
  await page.getByRole('link', { name: 'Квартиры', exact: true }).click();
  const engineer = await openApartment(page, 'Инженер');
  await button(engineer, 'Обновить').click();
  await button(engineer, 'Проверить последствия решения').click();
  await button(engineer, 'Подтвердить решение').click();
  await expect.poll(async () => (await apartment(page)).changeWork?.status).toBe('Назначена');
  await closeCard(engineer);
  const tech = await openApartment(page, 'Наладчик 2 · Наладчик');
  await button(tech, 'Начать работу по изменению').click();
  await expect.poll(async () => (await apartment(page)).changeWork?.status).toBe('Применена');
  const applied = await apartment(page);
  expect(applied).toMatchObject({ version: 3, sealed: false, bound: sealed.bound, phase: 'heads' });
  await tech.getByLabel('Список выполненных работ').fill('Применено новое размещение');
  await expect(tech.getByLabel('По шаблону', { exact: true })).toBeChecked();
  await button(tech, 'Сохранить объём работ').click();
  await expect
    .poll(async () => (await apartment(page)).returnToWork.workList)
    .toBe('Применено новое размещение');
  expect(applied.readySnapshot).toEqual(sealed.readySnapshot);
  const work = tech.getByRole('region', { name: 'Работа по новой версии шаблона' });
  expect(applied.changeWork.tasks.length).toBeGreaterThan(0);
  for (const task of applied.changeWork.tasks) await packTick(work, task);
  expect((await apartment(page)).changeWork.technicalComplete).not.toBe(true);
  const heads = applied.snapshot.positions.filter((p) => p.type.startsWith('head-'));
  for (const [i, head] of heads.entries())
    await verifySpeaker(tech, head.code, i === heads.length - 1);
  await verifyDevices(tech, applied, false);
  await expect(stageTab(tech, 'Проверка комплекта')).toHaveAttribute('aria-selected', 'true');
  const codes = applied.snapshot.positions.map((p) => p.code);
  await passFinalChecks(tech, codes.length);
  await expect(stageTab(tech, 'Упаковка')).toHaveAttribute('aria-selected', 'true');
  expect((await apartment(page)).changeWork).toMatchObject({
    technicalComplete: true,
    status: 'Применена',
  });
  await packTick(tech, 'Взята новая коробка; прежняя коробка и пломба выведены из использования');
  await packAndSeal(page, tech, codes, sealed.readySnapshot);
  const ready = await apartment(page);
  expect(ready.changeWork).toMatchObject({ kind: 'update', status: 'Завершена' });
  expect(ready.returnHistory.at(-1)).toMatchObject({
    status: 'Завершён',
    previousReadyAt: sealed.readySnapshot.at,
  });
  expect(ready.readySnapshot.at).not.toBe(sealed.readySnapshot.at);
  expect(ready.packing.photos.sealed.ref).not.toBe(sealed.packing.photos.sealed.ref);
  await shot(page, info.outputPath('uc12-resealed.png'));
  await closeCard(tech);
  await ship(page);
});

async function replaceLeakSensor(page, drawer, sealed, finish) {
  const code = 'Ws1';
  const previous = sealed.bound[code];
  expect(typeof previous).toBe('string');
  await stageTab(drawer, 'Устройства').click();
  const card = await select(drawer, code);
  await button(card, 'Заменить устройство').click();
  await button(
    page.getByRole('dialog', { name: `Заменить устройство ${code}?`, exact: true }),
    'Отключить устройство',
  ).click();
  await expect(finish).toBeDisabled();
  const invalid = await apartment(page);
  expect(invalid.phase).toBe('devices');
  expect(invalid.bound[code]).toBeUndefined();
  expect(invalid.finalChecks).toBeUndefined();
  expect(invalid.deviceStageHistory.at(-1)).toMatchObject({ reason: 'service-reset', code });
  const resets = invalid.finishJournal
    .slice(sealed.finishJournal.length)
    .filter((e) => e.key.startsWith('reset-'));
  expect(resets.map((e) => e.key)).toEqual(['reset-devices', 'reset-tests']);
  expect(invalid.readySnapshot).toEqual(sealed.readySnapshot);
  const replacement = await select(drawer, code);
  await bind(drawer, replacement);
  const settings = button(replacement, 'Применить настройки к устройству');
  if (await settings.count()) await applySettings(replacement);
  const observation = replacement.locator('[aria-label="Последнее событие"]');
  await expect(observation.locator('strong')).toHaveText(/\S/);
  await expect(observation.locator('time')).toBeVisible();
  await tickDev(replacement, 'Проверено');
  await label(drawer, replacement, code, { last: true });
  await expect(stageTab(drawer, 'Проверка комплекта')).toHaveAttribute('aria-selected', 'true');
  await expect(finish).toBeDisabled();
  const paired = await apartment(page);
  expect(typeof paired.bound[code]).toBe('string');
  expect(paired.bound[code]).not.toBe(previous);
  await passFinalChecks(drawer, sealed.snapshot.positions.length);
  await expect(finish).toBeEnabled();
  const checked = await apartment(page);
  expect(checked.finishHistory.map((h) => h.to)).toEqual(['packing', 'sealed', 'packing']);
  expect(checked.packing).toEqual(sealed.packing);
  expect(checked.readySnapshot).toEqual(sealed.readySnapshot);
}

async function scenario(page, context, info, replace) {
  test.setTimeout(600000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const sealed = await assembleAndSeal(page);
  await ship(page);

  // UC-19: менеджер застройщика выдаёт приглашение до сервиса.
  await actor(page, 'Менеджер застройщика');
  const residentRow = page.getByRole('row').filter({
    has: page.getByRole('checkbox', { name: `Выбрать квартиру ${NUMBER}`, exact: true }),
  });
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(NUMBER);
  await button(page, `Взять себе квартиру ${NUMBER}`).click();
  await button(page, `Пригласить в квартиру ${NUMBER}`).click();
  await button(page, 'Сформировать').click();
  const link = await page.getByLabel('Навигационная ссылка').inputValue();
  expect(/#\/resident\/[0-9a-f]{36}$/.test(link), 'ссылка #/resident/<token>').toBe(true);
  const invite = page.locator('[aria-labelledby="resident-invite-title"]');
  await button(invite, 'Закрыть').click();
  await expect(invite).toHaveCount(0);
  const publicPage = await context.newPage();
  await publicPage.goto('/' + link.slice(link.indexOf('#')));
  await residentState(publicPage, 'NP-30');

  // UC-18: РП застройщика передаёт в сервис, РП интегратора подтверждает и назначает.
  let card = await openApartment(page, 'РП застройщика');
  await button(card, 'Передать в сервис').click();
  let form = modal(page, `Передать в сервис · квартира ${NUMBER}`);
  await form
    .getByRole('textbox', { name: 'Что нужно сделать (обязательно)', exact: true })
    .fill('Не срабатывает датчик протечки');
  await pickSelect(form, 'Место выполнения работ (обязательно)', 'Квартира');
  await button(form, 'Передать в сервис').click();
  await toast(page, 'Заявка передана на подтверждение');
  const request = (await services(page)).at(-1);
  // Внутренний статус (wire/хранилище) и подпись для пользователя — раздельно (serviceStatusLabel).
  expect(request.status).toBe('На подтверждении');
  await expect(banner(card)).toContainText(`${request.id}`);
  await expect(banner(card)).toContainText('Создана');
  await closeCard(card);
  await publicPage.reload();
  await residentState(publicPage, 'NP-20');

  card = await openApartment(page, 'РП интегратора');
  await button(banner(card), 'Подтвердить').click();
  form = modal(page, `Подтвердить заявку ${request.id}`);
  await form
    .getByRole('textbox', { name: 'Комментарий (необязательно)', exact: true })
    .fill('Выезд наладчика');
  await button(form, 'Подтвердить').click();
  await toast(page, 'Заявка подтверждена');
  await button(card, 'Сменить наладчика').click();
  form = modal(page, 'Сменить наладчика');
  await pickSelect(form, 'Наладчик', 'Наладчик 1');
  await button(form, 'Применить (1)').click();
  await expect(form).toHaveCount(0);
  await closeCard(card);

  // Старая вкладка: Наладчик 1 открыл карточку до смены исполнителя.
  const oldTab = await context.newPage();
  oldTab.on('pageerror', (error) => errors.push('old: ' + error.message));
  await oldTab.goto('/');
  const oldCard = await openApartment(oldTab, 'Наладчик');
  await expect(button(banner(oldCard), 'Начать работу по сервису')).toBeVisible();

  card = await openApartment(page, 'РП интегратора');
  await button(card, 'Сменить наладчика').click();
  form = modal(page, 'Сменить наладчика');
  await pickSelect(form, 'Наладчик', 'Наладчик 2');
  await button(form, 'Применить (1)').click();
  await expect(form).toHaveCount(0);
  await closeCard(card);
  const beforeOld = await revision(page);
  const startOld = button(banner(oldCard), 'Начать работу по сервису');
  if (await startOld.isVisible()) {
    await startOld.click();
    await expect(oldTab.getByRole('alert', { name: 'Уведомление' })).toBeVisible();
    info.annotations.push({
      type: 'old-tab',
      description: await oldTab.getByRole('alert', { name: 'Уведомление' }).innerText(),
    });
  }
  expect(await revision(page)).toBe(beforeOld);
  expect((await services(page)).find((s) => s.id === request.id).status).toBe('Подтверждена');

  // Назначенный наладчик 2: начать → пауза → возобновить → завершить.
  card = await openApartment(page, 'Наладчик 2 · Наладчик');
  await button(banner(card), 'Начать работу по сервису').click();
  await expect(banner(card)).toContainText('Исполняется');
  let saved = unpackStoredKitState(JSON.parse(await raw(page)));
  expect(saved.services.find((s) => s.id === request.id).status).toBe('Работы начаты');
  const started = saved.rows.find((r) => r.number === NUMBER);
  expect([started.worker, started.started, started.sealed]).toEqual(['w2', true, false]);

  // Другой наладчик (старая вкладка Наладчика 1) не получает действий сервиса и паузы.
  await oldTab.reload();
  const otherCard = await settledDrawer(oldTab);
  await expect(oldTab.locator('.role').getByRole('combobox')).toHaveValue('Наладчик');
  await expect(button(otherCard, 'Приостановить работу')).toHaveCount(0);
  await expect(button(otherCard, 'Завершить сервис')).toHaveCount(0);

  await button(banner(card), 'Приостановить работу').click();
  form = modal(page, 'Приостановить работу');
  await expect(form).toContainText('Пауза доступна в безопасной точке.');
  await pickSelect(form, 'Причина паузы', 'Нет оборудования');
  await button(form, 'Подтвердить').click();
  await expect(banner(card)).toContainText('Работа приостановлена');
  await button(banner(card), 'Продолжить работу').click();
  await expect(banner(card)).not.toContainText('Работа приостановлена');
  saved = unpackStoredKitState(JSON.parse(await raw(page)));
  const resumed = saved.rows.find((r) => r.number === NUMBER);
  expect(resumed.workSessionHistory.map((h) => h.action)).toEqual(['pause', 'resume']);
  expect(resumed.paused).toBe(false);
  const pause = saved.services.find((s) => s.id === request.id).pauses.at(-1);
  expect(pause).toMatchObject({ by: 'w2', reason: 'Нет оборудования' });
  expect(pause.until).toBeTruthy();

  const finish = button(banner(card), 'Завершить сервис');
  if (replace) await replaceLeakSensor(page, card, sealed, finish);
  await expect(finish).toBeVisible();
  // Обёртка <span> получает title только при блокере; без блокера атрибута нет.
  info.annotations.push({
    type: 'complete-blocker',
    description: await finish.evaluate(
      (node) => node.closest('span')?.getAttribute('title') || 'нет блокера',
    ),
  });
  await expect(finish).toBeEnabled();
  await finish.click();
  form = modal(page, `Завершить сервис ${request.id}`);
  await form.getByRole('checkbox', { name: 'Сервисные', exact: true }).press('Space');
  await button(form, 'Завершить сервис').click();
  await expect(
    page
      .getByRole('alert', { name: 'Уведомление' })
      .filter({ hasText: 'Опишите выполненные работы' }),
  ).toBeVisible();
  expect((await services(page)).find((s) => s.id === request.id).status).toBe('Работы начаты');
  await form
    .getByRole('textbox', { name: 'Что выполнено (обязательно)', exact: true })
    .fill(
      replace
        ? 'Датчик протечки заменён, проверки пройдены'
        : 'Проверки пройдены, замена не потребовалась',
    );
  await button(form, 'Завершить сервис').click();
  await expect(banner(card)).toHaveCount(0);
  const history = card.locator('.service-history');
  await history.getByRole('tab').click();
  await expect(history).toContainText(`${request.id} · Завершена`);
  await shot(page, info.outputPath('service-full-closed.png'));
  saved = unpackStoredKitState(JSON.parse(await raw(page)));
  const closed = saved.services.find((s) => s.id === request.id);
  expect(closed.status).toBe('Завершена');
  expect(closed.workTypes).toEqual(['Сервисные']);
  expect(closed.completedSnapshot.rowId).toBe(resumed.id);
  const done = saved.rows.find((r) => r.number === NUMBER);
  expect([done.sealed, done.shipped, done.resident ?? false]).toEqual([true, true, false]);
  expect(done.readySnapshot).toEqual(sealed.readySnapshot);
  expect(done.packing).toEqual(sealed.packing);

  // Ранее выданное приглашение снова действует.
  await publicPage.reload();
  await residentState(publicPage, 'NP-30');
  await closeCard(card);
  await actor(page, 'Менеджер застройщика');
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(NUMBER);
  await expect(residentRow).toContainText('Сформировано');
  expect(errors).toEqual([]);
}
