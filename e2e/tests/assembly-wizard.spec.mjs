import { unpackStoredKitState } from '../../frontend/src/api/kit-lifecycle.ts';
import { test, expect } from '@playwright/test';
import { settledDrawer } from '../helpers/drawer.mjs';
import { pickSelect } from '../helpers/select.mjs';

// Мастер UC-08 → UC-09 → UC-10 в основном приложении от роли «Наладчик».
// Вход: штатный демо-сид UC-07 (головные завершены, этап «Устройства»). Конечные устройства
// привязываются, настраиваются, проверяются и маркируются в UI; переход в «Проверку комплекта»
// делает сервер по фактическим проверкам — без подстановки deviceChecks/phase.
// Не покрыто здесь: UC-05/06 из новой квартиры (контрольный путь registry, UC-06).
// Полный путь мастера по ОДНОЙ новой квартире в основном приложении, без сидирования и смены phase:
// Инженер создаёт квартиру (UC-02) и назначает опубликованный шаблон, РП назначает наладчика,
// наладчик проходит подготовку (UC-05), штатную привязку Hn (UC-06) со сверкой и маркировкой (UC-07),
// конечные устройства (UC-08), итоговые проверки (UC-09), упаковку и пломбу (UC-10).
// Действия УД/Салют в демо явно эмулируются кнопками прототипа; запуск сценария — эмуляция ЛК.
const KEY = 'smarthome-sdds-registry-v1';
const NUMBER = '801';
const raw = (page) => page.evaluate((key) => localStorage.getItem(key), KEY);
const apartment = async (page, number = NUMBER) =>
  unpackStoredKitState(JSON.parse(await raw(page))).rows.find((r) => r.number === number);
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

async function startNewApartment(page, number, template) {
  await page.goto('/');
  if (number === '102') {
    await actor(page, 'Наладчик');
  } else {
    await actor(page, 'Инженер');
    await button(page, 'Добавить квартиру').click();
    const add = page.getByRole('dialog', { name: 'Добавить квартиру' });
    await add.getByRole('textbox', { name: 'Квартира', exact: true }).fill(number);
    await add.getByRole('spinbutton', { name: 'Этаж', exact: true }).fill('7');
    await button(add, 'Добавить квартиру').click();
    await expect(add).toHaveCount(0);
    await assign(page, number, 'шаблон', template);
    await actor(page, 'РП интегратора');
    await assign(page, number, 'наладчика', 'Наладчик 2');
    await actor(page, 'Наладчик 2 · Наладчик');
  }
  await find(page, number);
  await button(row(page, number), 'Открыть').click();
  const drawer = page.getByRole('region', { name: `Квартира ${number}`, exact: true });
  if (number === '102') {
    await button(drawer, 'Взять квартиру себе').click();
  }
  const prep = drawer.getByRole('region', { name: 'Подготовка к сборке', exact: true });
  if (number === '102') {
    await button(prep, 'Приостановить квартиру 201').click();
    await pickSelect(prep, 'Причина паузы', 'Нет оборудования');
    await button(prep, 'Подтвердить действие').click();
    await expect(
      prep.getByRole('checkbox', { name: 'Весь состав приборов подготовлен' }),
    ).toBeEnabled();
  }
  for (const name of await prep
    .getByRole('checkbox')
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-label'))))
    await tick(prep, name);
  await button(prep, 'Начать работу').click();
  await expect(page.getByRole('status').filter({ hasText: 'Сборка начата.' })).toBeVisible();
  await expect(
    drawer.getByRole('tab', { name: 'Головные устройства', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  return drawer;
}

async function bindSpeaker(page, drawer, code, { last, number = NUMBER }) {
  const sn = `SN-BOX-${number}-${code}`;
  const head = drawer.getByRole('region', { name: `Головная позиция ${code}`, exact: true });
  const search = head.getByRole('region', { name: `Поиск устройства ${code}`, exact: true });
  await button(search.locator('[data-speaker-stage="1"]'), 'Готово').click();
  await search.getByRole('textbox', { name: 'Серийный номер колонки' }).fill(sn);
  await search.locator('[data-speaker-stage="2"]').getByRole('button', { name: 'Готово' }).click();
  if (number === '102' && code === 'H1') await page.reload();
  await expect(search.getByRole('status', { name: /^Подключено:/ })).toBeVisible();
  await expect(search).toContainText(`S/N: ${sn}`);
  await head.getByRole('checkbox', { name: 'Совпадают', exact: true }).press('Space');
  await expect(head.getByRole('checkbox', { name: 'Совпадают', exact: true })).toBeChecked();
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

async function bind(dialog, card, reload = false) {
  await card.getByRole('button', { name: 'Запустить поиск', exact: true }).click();
  if (reload) {
    await expect(card.getByRole('button', { name: 'Остановить поиск', exact: true })).toBeVisible();
    await card.page().reload();
  }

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

async function label(dialog, card, code, { last = false, observePrint = true } = {}) {
  await card.getByRole('button', { name: 'Напечатать наклейки', exact: true }).click();
  const confirm = dialog.getByRole('region', { name: `Маркировка ${code}`, exact: true });
  await expect(confirm).toContainText('На устройство');
  await expect(confirm).toContainText('На слот коробки');
  // Печать наклеек: диалог браузера в тесте не открываем, считаем вызовы. Документ наклеек —
  // sandbox без скриптов, поэтому print подменяется из родительской страницы.
  if (observePrint)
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
    // Р-140: перезапуск питания стенда после отключения интернета.
    else if (key === 'final_power_cycle')
      await check('Питание перезапущено, устройства включились');
    else if (key.startsWith('final_offline_')) await check('Сценарий сработал');
    else if (key === 'final_restore') {
      await row.getByRole('button', { name: 'Подтвердить', exact: true }).click();
      if (!last) await expect(row.getByRole('button', { name: '✓ Подтверждено' })).toBeVisible();
    } else if (key.startsWith('final_engineer_')) await check('Проверка выполнена');
    else throw new Error('Неизвестная строка итоговых проверок: ' + key);
  }
}

for (const number of ['102', '801'])
  test(
    'полный путь: квартира ' +
      number +
      ' из реестра → подготовка → Hn → устройства → проверка комплекта → упаковка → пломба',
    async ({ page }) => {
      test.setTimeout(420000);
      const dialog = await startNewApartment(page, number, 'Однокомнатная');
      expect((await apartment(page, number)).assemblyStart.headPlan.source).toBe(
        'v8.12-system-minimum',
      );
      // Головные — по снимку квартиры; контрольный шаблон пути содержит только колонки (хаб — head-binding.spec).
      const heads = (await apartment(page, number)).snapshot.positions.filter((p) =>
        p.type.startsWith('head-'),
      );
      expect(heads.length).toBeGreaterThan(0);
      expect(heads.every((h) => h.type.startsWith('head-speaker'))).toBe(true);
      for (const [i, h] of heads.entries())
        await bindSpeaker(page, dialog, h.code, { last: i === heads.length - 1, number });
      const start = await apartment(page, number);
      expect(start.phase).toBe('devices');
      for (const h of heads) {
        expect(start.headBindings[h.code]).toMatchObject({
          status: 'confirmed',
          sn: `SN-BOX-${number}-${h.code}`,
        });
        expect(start.bound[h.code]).toBe(start.headBindings[h.code].deviceId);
      }
      expect(start.deviceChecks ?? {}).toEqual({});

      // Конечные устройства — по снимку этой квартиры (данные шаблона не захардкожены):
      // многоканальный — каждый канал отдельным узлом дерева; одна пара наклеек на прибор.
      const esc = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const tree = dialog.getByRole('complementary', { name: 'Комнаты и устройства' });
      const devices = start.snapshot.positions.filter((p) => !p.type.startsWith('head-'));
      expect(devices.length).toBeGreaterThan(0);
      for (const [i, p] of devices.entries()) {
        const card = await select(dialog, p.code);
        await bind(dialog, card, number === '102' && p.code === devices[0].code);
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
        await label(dialog, card, p.code, {
          last: last || Boolean(channels),
          observePrint: number !== '102',
        });
        if (!last) await expect(card).toContainText('Позиция завершена ·');
      }
      if (number !== '102')
        expect(await page.evaluate(() => window.__printed)).toBe(devices.length);

      await expect(
        dialog.getByRole('tab', { name: 'Проверка комплекта', exact: true }),
      ).toHaveAttribute('aria-selected', 'true');
      await page.screenshot({ path: 'test-results/wizard-tests.png', fullPage: true });
      await expect(stageTab(dialog, 'Проверка комплекта')).toHaveAttribute('aria-selected', 'true');
      let row = await apartment(page, number);
      expect(row.phase).toBe('tests');
      expect(row.deviceStageHistory.at(-1)).toMatchObject({
        from: 'devices',
        to: 'tests',
        actorId: start.worker,
      });

      const codes = row.snapshot.positions.map((p) => p.code);
      await passFinalChecks(dialog, codes.length);
      await expect(stageTab(dialog, 'Упаковка')).toHaveAttribute('aria-selected', 'true');
      row = await apartment(page, number);
      expect(row.phase).toBe('packing');
      expect(row.finishHistory.map((h) => h.to)).toEqual(['packing']);

      const left = dialog.getByRole('region', { name: 'Перенос со стенда и вложения' });
      const right = dialog.getByRole('region', { name: 'Пломба комплекта' });
      for (const code of codes) {
        await left
          .getByLabel(new RegExp('^Выбрать фото: ' + code + ' '))
          .setInputFiles(image(code + '.png'));
        await expect(
          left.getByRole('img', { name: new RegExp('^Фото: ' + code + ' ') }),
        ).toBeVisible();
      }
      await packTick(left, 'Комплект перенесён в коробку, на стенде ничего не осталось');
      const doc = page.waitForEvent('download');
      await left.getByRole('button', { name: 'Сформировать PDF', exact: true }).click();
      expect((await doc).suggestedFilename()).toBe('KIT-' + number + '-document.pdf');
      await packTick(left, 'Схема, состав и инструкции для этой квартиры вложены');
      await left.getByLabel(/^Выбрать фото: Открытая коробка/).setInputFiles(image('box.png'));
      await packTick(left, 'Коробка закрыта и готова к опломбированию');
      const seal = page.waitForEvent('download');
      await right.getByRole('button', { name: 'Скачать PDF', exact: true }).click();
      expect((await seal).suggestedFilename()).toBe('KIT-' + number + '-seal.pdf');
      await packTick(right, 'Пломба распечатана, адрес и код читаются');
      await packTick(right, 'Пломба физически наклеена на коробку');
      expect((await apartment(page, number)).sealed).not.toBe(true);
      await right
        .getByLabel(/^Выбрать фото: Коробка с наклеенной пломбой/)
        .setInputFiles(image('sealed.png'));
      await expect.poll(async () => (await apartment(page, number)).sealed).toBe(true);
      row = await apartment(page, number);
      expect(row.finishHistory.map((h) => h.to)).toEqual(['packing', 'sealed']);
      const completed = row.finishJournal.filter((e) => e.key.startsWith('step-'));
      expect(completed.map((e) => e.key)).toEqual([
        'step-prep',
        'step-heads',
        'step-devices',
        'step-tests',
        'step-packing',
      ]);
      for (const { at, text } of completed)
        expect(row.readySnapshot.history).toContainEqual({ at, text });
      expect(row.readySnapshot.rowId).toBe(start.id);
      const stored = await raw(page);
      expect(stored).not.toContain('data:image');

      await page.reload();
      const again = await settledDrawer(page);
      await expect(stageTab(again, 'Упаковка')).toHaveAttribute('aria-selected', 'true');
      await expect(
        again
          .getByRole('region', { name: 'Пломба комплекта' })
          .getByRole('img', { name: /^Фото: Коробка с наклеенной пломбой/ }),
      ).toBeVisible();
      expect(await raw(page)).toBe(stored);
    },
  );
