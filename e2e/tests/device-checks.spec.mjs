import { test, expect } from '@playwright/test';
import { devicePairingDemoState } from '../../frontend/src/demo/device-pairing-demo.mjs';
import { settledDrawer } from '../helpers/drawer.mjs';

const KEY = 'smarthome-sdds-registry-v1';
const stored = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY);
const apartment = async (page, id = 'a3') => (await stored(page)).rows.find((r) => r.id === id);

async function open(page) {
  await page.addInitScript(
    ({ key, value }) => {
      if (window === window.top && !sessionStorage.getItem('checks-seeded')) {
        localStorage.setItem(key, JSON.stringify(value));
        sessionStorage.setItem('checks-seeded', '1');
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
  return settledDrawer(page);
}

async function select(dialog, code) {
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
async function tick(scope, name, { last = false } = {}) {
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
  await tick(card, 'Напечатаны');
  await expect(card).toContainText('Наклейте одинаковый код на прибор и его слот.');
  await tick(card, 'Наклеена на устройство');
  await tick(card, 'Наклеена на слот', { last });
}

test('UC-08: S1 по каналам, S2 и Ws1 — этап «Устройства» завершается сам и открывает «Проверку комплекта»', async ({
  page,
}) => {
  test.setTimeout(150000);
  const dialog = await open(page);

  // S2 — одноканальный выключатель: настройки → команда → «Проверено» → маркировка.
  let card = await select(dialog, 'S2');
  await bind(dialog, card);
  await expect(card.getByRole('button', { name: 'Включить', exact: true })).toBeDisabled();
  await expect(card).toContainText('Событий ещё не было');
  await applySettings(card);
  await card.getByRole('button', { name: 'Включить', exact: true }).click();
  await expect(card).toContainText('Включено');
  await expect(
    card.getByRole('button', { name: 'Напечатать наклейки', exact: true }),
  ).toBeDisabled();
  await tick(card, 'Проверено');
  await label(dialog, card, 'S2');
  await expect(card).toContainText('Позиция завершена ·');
  await expect(card).toContainText('Готово');
  expect(await page.evaluate(() => window.__printed)).toBe(1);

  // S1 — двухканальный: проверка каждой клавиши отдельно, одна пара общих наклеек.
  card = await select(dialog, 'S1');
  await bind(dialog, card);
  await applySettings(card);
  // Каналы — отдельные узлы дерева «Комнаты и устройства» (flowTree прототипа).
  const tree = dialog.getByRole('complementary', { name: 'Комнаты и устройства' });
  await expect(tree.getByRole('button', { name: /^S1 · Основной свет/ })).toContainText(
    '2-к выключатель (левая) · H1',
  );
  await expect(tree.getByRole('button', { name: /^S1 · Дополнительный свет/ })).toContainText(
    '2-к выключатель (правая) · H1',
  );
  for (const [name, title] of [
    ['Основной свет', 'Проверка левая клавиша'],
    ['Дополнительный свет', 'Проверка правая клавиша'],
  ]) {
    await tree.getByRole('button', { name: new RegExp(`^S1 · ${name}`) }).click();
    await expect(tree.getByRole('button', { name: new RegExp(`^S1 · ${name}`) })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const panel = card.getByRole('region', { name: `Канал ${name}`, exact: true });
    await expect(panel).toContainText(title);
    await expect(panel).toContainText('Наблюдайте только выбранную клавишу/канал.');
    await expect(panel).toContainText('Событие ещё не получено');
    await panel.getByRole('button', { name: 'Включить', exact: true }).click();
    await expect(panel).toContainText('Включено');
    await panel.getByRole('button', { name: 'Выключить', exact: true }).click();
    await expect(panel).toContainText('Выключено');
    await tick(panel, 'Реакция на включение и выключение верная');
    await tick(panel, 'Источник события и канал совпадают');
    if (title === 'Проверка левая клавиша') {
      await card.getByRole('button', { name: 'Напечатать наклейки', exact: true }).click();
      const confirm = dialog.getByRole('region', { name: 'Маркировка S1', exact: true });
      await expect(confirm).toContainText(
        'Один физический прибор, два логических устройства. Печатается одна пара наклеек, не по паре на канал.',
      );
      await confirm.getByRole('button', { name: 'Отмена', exact: true }).click();
    }
  }
  await page.screenshot({ path: 'test-results/device-checks-s1-channels.png', fullPage: true });
  await label(dialog, card, 'S1', { last: true });
  await expect(card).toContainText(
    'Маркировка выполнена для всех каналов. Повторная печать не требуется.',
  );
  await expect(
    card.getByRole('region', { name: 'Канал Дополнительный свет', exact: true }),
  ).toContainText('Это логическое устройство проверено');
  await expect(
    dialog
      .getByRole('complementary', { name: 'Комнаты и устройства' })
      .getByRole('button', { name: /^S1 · Основной свет/ }),
  ).toHaveAccessibleName(/Проверено$/);
  await expect(card).toContainText('Позиция завершена ·');

  // Ws1 — датчик протечки без настроек: событие приходит от прибора (демо).
  card = await select(dialog, 'Ws1');
  await bind(dialog, card);
  await expect(card).toContainText('Намочите контакты датчика');
  await expect(card).not.toContainText('Применение настроек');
  await expect(card).toContainText('Протечка обнаружена');
  await dialog.getByRole('tab', { name: 'Состояние и история этапа', exact: true }).click();
  const stage = dialog.getByRole('region', { name: 'Состояние этапа «Устройства»' });
  await expect(stage).toContainText('Этап завершится автоматически');
  await expect(stage).toContainText('Логических устройств: 5 из 6 проверено');
  await tick(card, 'Проверено');
  await page.screenshot({ path: 'test-results/device-checks-ws1.png', fullPage: true });
  // Последняя отметка завершает этап: карточка «Устройства» сменяется следующим этапом.
  await label(dialog, card, 'Ws1', { last: true });

  await expect(
    dialog.getByRole('tab', { name: 'Проверка комплекта', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await page.screenshot({ path: 'test-results/device-checks-tests.png', fullPage: true });
  const row = await apartment(page);
  expect(row.phase).toBe('tests');
  expect(row.deviceStageHistory.at(-1)).toMatchObject({ from: 'devices', to: 'tests' });
  expect(row.pairingHistory.at(-1).text).toBe('Этап завершён автоматически: Устройства');
  expect(row.deviceSettingsApplied.S1.deviceId).toBe(row.bound.S1);
});

test('UC-08: «Не соответствует» блокирует канал до повторной проверки', async ({ page }) => {
  test.setTimeout(60000);
  const dialog = await open(page);
  const card = await select(dialog, 'S1');
  await bind(dialog, card);
  await applySettings(card);
  const panel = card.getByRole('region', { name: 'Канал Основной свет', exact: true });
  await panel.getByRole('button', { name: 'Включить', exact: true }).click();
  await panel.getByRole('button', { name: 'Не соответствует', exact: true }).click();
  const fail = dialog.getByRole('region', { name: 'Канал не прошёл проверку', exact: true });
  await expect(fail).toContainText('Не пройдена проверка: Левая клавиша');
  await expect(fail.getByRole('button', { name: 'Зафиксировать', exact: true })).toBeDisabled();
  await fail
    .getByRole('textbox', { name: 'Наблюдаемый результат' })
    .fill('Включилась правая клавиша');
  await fail.getByRole('button', { name: 'Зафиксировать', exact: true }).click();
  await expect(panel).toContainText('Включилась правая клавиша');
  await expect(panel.getByRole('button', { name: 'Включить', exact: true })).toBeDisabled();
  await panel
    .getByRole('button', { name: 'Причина устранена — повторить проверку', exact: true })
    .click();
  await expect(panel.getByRole('button', { name: 'Включить', exact: true })).toBeEnabled();
  await expect(panel).toContainText('Событие ещё не получено');
});

test('UC-08/UC-11: на паузе проверки и маркировка недоступны', async ({ page }) => {
  const dialog = await open(page);
  const card = await select(dialog, 'Ws1');
  await bind(dialog, card);
  await expect(card).toContainText('Протечка обнаружена');
  await dialog.getByRole('button', { name: 'Приостановить', exact: true }).click();
  await dialog.getByRole('button', { name: 'Подтвердить действие', exact: true }).click();
  await expect(dialog.getByRole('region', { name: 'Подключение устройств' })).toContainText(
    'Работа приостановлена',
  );
  await expect(box(card, 'Проверено')).toBeDisabled();
  await expect(
    card.getByRole('button', { name: 'Напечатать наклейки', exact: true }),
  ).toBeDisabled();
  const before = (await apartment(page)).deviceEvidence;
  await page.waitForTimeout(1500);
  expect((await apartment(page)).deviceEvidence).toEqual(before);
});

test('UC-08: пауза во время применения настроек — ответ не засчитан, продолжение ждёт безопасного состояния', async ({
  page,
}) => {
  test.setTimeout(60000);
  const dialog = await open(page);
  const card = await select(dialog, 'S2');
  await bind(dialog, card);
  await card.getByRole('button', { name: 'Применить настройки к устройству', exact: true }).click();
  await expect(
    card.getByRole('progressbar', { name: 'Применение настроек к устройству' }),
  ).toBeVisible();
  // Во время активного применения пауза доступна в основном UI.
  const pause = dialog.getByRole('button', { name: 'Приостановить', exact: true });
  await expect(pause).toBeEnabled();
  await pause.click();
  await dialog.getByRole('button', { name: 'Подтвердить действие', exact: true }).click();
  await expect(dialog).toContainText('Работа приостановлена.');
  let row = await apartment(page);
  expect(row.kitStatus).toBe('K4');
  expect(row.deviceOperation).toMatchObject({ status: 'running', pauseRequested: true });
  // Продолжить нельзя, пока сервер не получил ответ устройства.
  await expect(dialog).toContainText('Дождитесь завершения операции на устройстве');
  await expect(
    dialog.getByRole('button', { name: 'Продолжить работу', exact: true }),
  ).toBeDisabled();
  await page.screenshot({ path: 'test-results/device-settings-pause-running.png', fullPage: true });
  await card.screenshot({ path: 'test-results/device-settings-pause-running-card.png' });
  // Ответ пришёл после паузы: сервер фиксирует interrupted, настройки не засчитаны.
  await expect
    .poll(async () => (await apartment(page)).deviceOperation.status, { timeout: 12000 })
    .toBe('interrupted');
  row = await apartment(page);
  expect(row.deviceSettingsApplied?.S2).toBeUndefined();
  const resume = dialog.getByRole('button', { name: 'Продолжить работу', exact: true });
  await expect(resume).toBeEnabled({ timeout: 5000 });
  await resume.click();
  await dialog.getByRole('button', { name: 'Подтвердить действие', exact: true }).click();
  await expect(card).toContainText(
    'Применение настроек прервано паузой. Ответ устройства не засчитан',
  );
  await card.screenshot({ path: 'test-results/device-settings-interrupted-card.png' });
  await applySettings(card);
  await expect(card.getByRole('button', { name: 'Включить', exact: true })).toBeEnabled();
});

test('UC-08: неизвестный исход применения настроек — повтор скрыт, обновление пассивное', async ({
  page,
}) => {
  test.setTimeout(60000);
  let dialog = await open(page);
  let card = await select(dialog, 'S2');
  await bind(dialog, card);
  // Состояние сервера после неподтверждённого ответа УД (демо-адаптер всегда отвечает applied).
  await page.evaluate((key) => {
    const state = JSON.parse(localStorage.getItem(key));
    const row = state.rows.find((r) => r.id === 'a3');
    state.revision += 1;
    // Долг серверного уровня, ключ — deviceId физического прибора.
    state.deviceSettingsUnknown = {
      [row.bound.S2]: {
        rowId: 'a3',
        code: 'S2',
        operationId: 'settings-a3-S2-x',
        kind: 'settings',
        at: new Date().toISOString(),
      },
    };
    localStorage.setItem(key, JSON.stringify(state));
  }, KEY);
  // Перезагрузка страницы: демо-сервер читает состояние заново (сид не повторяется).
  dialog = await open(page);
  card = await select(dialog, 'S2');
  await expect(card).toContainText(
    'Устройство могло принять настройки. Результат не подтверждён, поэтому повторное применение заблокировано.',
  );
  await expect(
    card.getByRole('button', { name: 'Применить настройки к устройству', exact: true }),
  ).toHaveCount(0);
  const before = (await stored(page)).revision;
  await card.getByRole('button', { name: 'Обновить данные позиции', exact: true }).click();
  await expect(card).toContainText('Не опрашивает устройство');
  await expect(card).toContainText(
    'Для продолжения можно выбрать другой экземпляр через «Не то устройство».',
  );
  expect((await stored(page)).revision).toBe(before);
  await expect(card.getByRole('button', { name: 'Включить', exact: true })).toBeDisabled();
  await card.screenshot({ path: 'test-results/device-settings-unknown-card.png' });
  // Другой экземпляр в том же слоте не наследует долг, возврат прежнего — снова блок (после reload).
  const swap = (id) =>
    page.evaluate(
      ([key, next]) => {
        const state = JSON.parse(localStorage.getItem(key));
        const row = state.rows.find((r) => r.id === 'a3');
        state.revision += 1;
        const prev = row.bound.S2;
        row.bound.S2 = next || row.bound.S2 + '-B';
        return localStorage.setItem(key, JSON.stringify(state)) || prev;
      },
      [KEY, id],
    );
  const original = await swap(null);
  dialog = await open(page);
  card = await select(dialog, 'S2');
  await expect(
    card.getByRole('button', { name: 'Применить настройки к устройству', exact: true }),
  ).toHaveCount(1);
  await swap(original);
  dialog = await open(page);
  card = await select(dialog, 'S2');
  await expect(card).toContainText('повторное применение заблокировано');
  await expect(
    card.getByRole('button', { name: 'Применить настройки к устройству', exact: true }),
  ).toHaveCount(0);
});
