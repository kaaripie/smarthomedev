import { expect, test } from '@playwright/test';
import { freshCabinetState } from '../../frontend/src/demo/initial-state.ts';
import { createDemoApplicationApi } from '../../frontend/src/demo/application-api.ts';
import { selectDemoActor } from '../helpers/demo-actor.mjs';

// Р-05: карточка наладки всегда полная – все этапы и шаги с отметками статусов, исполнителем
// и временем. Различие только в одном – редактируется карточка или нет.

const stages = [
  'Подготовка',
  'Головные устройства',
  'Устройства',
  'Проверка комплекта',
  'Упаковка',
];
// Отметка шага: ФИО исполнителя и дата и время по Москве.
const stamp = (name) => new RegExp(name + ' · \\d{2}\\.\\d{2}\\.\\d{4}, \\d{2}:\\d{2} МСК');
// Выгрузка документов снимка – чтение, не действие наладки.
const readOnlyButtons = ['Скачать документацию', 'Скачать PDF пломбы'];

async function openCard(page, actor, row) {
  await page.goto('/');
  await selectDemoActor(page, actor);
  await page.goto('/#/objects/o1/apartments/' + row);
  const card = page.getByRole('region', { name: 'Карточка наладки', exact: true });
  await expect(card.getByRole('tablist', { name: 'Этапы наладки' })).toBeVisible();
  return card;
}

async function openStage(card, name) {
  await card
    .getByRole('tablist', { name: 'Этапы наладки' })
    .getByRole('tab', { name, exact: true })
    .click();
  await expect(card.getByRole('tabpanel')).toHaveAccessibleName(name);
  return card.locator('#assembly-content');
}

/** Структура этапа: заголовки блоков и шагов без названий позиций шаблона. */
async function blocks(content) {
  const headings = await content.locator('h2, h3, h4, section[aria-label]').evaluateAll((items) =>
    items
      // Строки итоговых проверок названы сценариями шаблона, заголовок завершения зависит от
      // статуса; общие – разделы и блоки.
      .filter(
        (el) =>
          !el.matches('[aria-label="Завершение этапа"] h3') &&
          !(
            el.tagName === 'H3' &&
            el.closest('[aria-label="Проверка комплекта на стенде"]') &&
            !el.classList.contains('scenario-section-title')
          ),
      )
      .map((el) =>
        (el.tagName === 'SECTION' ? el.getAttribute('aria-label') : el.textContent)
          .replace(/\s+/g, ' ')
          .trim()
          // Бейдж готовности фото – отметка статуса, а не блок.
          .replace(/ (?:есть|нужно сейчас|ожидает этапа)$/, ''),
      ),
  );
  // Коды и имена позиций у квартир разные, раздел дополнительных проверок есть не в каждом
  // шаблоне.
  const specific =
    /^(?:[A-Z][a-z]?\d|Головная позиция|Позиция |Канал |Маркировка |Поиск устройства |Дополнительные проверки$)/;
  return [...new Set(headings.filter((h) => !specific.test(h)))].sort();
}

/** Кнопки действий этапа: без дерева позиций, переключателя каналов и выгрузки снимка. */
async function actions(content) {
  const names = await content
    .getByRole('button')
    .evaluateAll((items) =>
      items
        .filter((el) => !el.closest('[aria-label="Комнаты и устройства"], .installer-channels'))
        .map((el) => el.textContent.trim()),
    );
  return names.filter((name) => !readOnlyButtons.includes(name));
}

async function structure(page, actor, row) {
  const card = await openCard(page, actor, row);
  const out = {};
  for (const name of stages) out[name] = await blocks(await openStage(card, name));
  return out;
}

test('К5 и К9 у администратора: те же этапы и блоки, что у К3, без кнопок действий', async ({
  page,
}) => {
  const live = await structure(page, 'admin', 'a3');
  for (const row of ['a5', 'a6']) {
    const frozen = await structure(page, 'admin', row);
    for (const name of stages) {
      for (const block of live[name])
        expect(frozen[name], `${row} / ${name}: ${block}`).toContain(block);
    }
    const card = await openCard(page, 'admin', row);
    for (const name of stages) {
      const content = await openStage(card, name);
      expect(await actions(content), `${row} / ${name}`).toEqual([]);
      await expect(content.getByRole('textbox')).toHaveCount(0);
      for (const box of await content.getByRole('checkbox').all()) await expect(box).toBeDisabled();
    }
    await expect(card.getByText(/не сохранены/)).toHaveCount(0);
  }
});

for (const [actor, row, worker] of [
  ['w1', 'a5', 'Наладчик 1'],
  ['admin', 'a5', 'Наладчик 1'],
  ['admin', 'a6', 'Наладчик 2'],
  ['rp', 'a7', 'Наладчик 2'],
]) {
  test(`${row} у ${actor}: исполнитель и время по Москве на каждом этапе`, async ({ page }) => {
    const card = await openCard(page, actor, row);
    for (const name of stages) {
      const content = await openStage(card, name);
      await expect(content.getByText(stamp(worker)).first(), `${name}`).toBeVisible();
      expect(await actions(content), `${name}`).toEqual([]);
    }
    // Головные: каждый шаг позиции – с отметкой (поиск, сверка, маркировка).
    const heads = await openStage(card, 'Головные устройства');
    for (const step of ['1. Поиск устройства', '2. Сверка с корпусом', '3. Маркировка'])
      await expect(heads.getByRole('heading', { name: step })).toBeVisible();
    await expect(heads.getByText(stamp(worker))).toHaveCount(3);
    // Упаковка: те же блоки фото, документа и пломбы, что у живой карточки.
    const packing = await openStage(card, 'Упаковка');
    for (const region of ['Перенос со стенда и вложения', 'Пломба комплекта'])
      await expect(packing.getByRole('region', { name: region })).toBeVisible();
    for (const step of [
      '1. Фото каждого устройства',
      '2. Фото открытой коробки',
      '3. Фото пломбированной коробки',
    ])
      await expect(packing.getByRole('heading', { name: step })).toBeVisible();
    await expect(packing.getByText(/^Загрузил:/).first()).toBeVisible();
  });
}

test('Снимок без готового состояния (missing): та же карточка с уведомлением SDDS', async ({
  page,
}) => {
  const state = freshCabinetState();
  delete state.rows.find((row) => row.id === 'a6').readySnapshot;
  await page.addInitScript((seed) => {
    const key = 'smarthome-sdds-registry-v1';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(seed));
  }, state);
  const card = await openCard(page, 'admin', 'a6');
  await expect(card.getByText('Снимок готовности не сохранён', { exact: false })).toBeVisible();
  await expect(card.getByRole('tablist', { name: 'Этапы наладки' }).getByRole('tab')).toHaveCount(
    stages.length + 1, // Р-138: + «Проверка монтажа» у администратора
  );
  const content = await openStage(card, 'Упаковка');
  expect(await actions(content)).toEqual([]);
});

test('Сервис К12 (Р-131): та же карточка, «Упаковка» – прежние отметки из снимка без действий', async ({
  page,
}) => {
  // «Вернуть в работу» отгруженного К9 302 – штатной командой эмулятора, без ручной правки строки.
  const store = new Map();
  const api = createDemoApplicationApi({
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  });
  await api.switchDemoAccount({ actorId: 'rp' });
  const { revision } = await api.getRegistry({ objectId: 'o1' });
  const back = await api.returnToWork({
    objectId: 'o1',
    rowId: 'a6',
    workerId: 'w2',
    stage: 'tests',
    reason: 'Не работает выключатель',
    expectedRevision: revision,
  });
  expect(back.mode).toBe('service');
  const key = 'smarthome-sdds-registry-v1';
  await page.addInitScript(
    ({ key, value }) => {
      if (!sessionStorage.getItem('k12-seeded')) {
        localStorage.setItem(key, value);
        sessionStorage.setItem('k12-seeded', '1');
      }
    },
    { key, value: store.get(key) },
  );
  for (const actor of ['w2', 'admin']) {
    const card = await openCard(page, actor, 'a6');
    // Р-138: администратору – ещё шаг «Проверка монтажа».
    await expect(card.getByRole('tablist', { name: 'Этапы наладки' }).getByRole('tab')).toHaveCount(
      stages.length + (actor === 'admin' ? 1 : 0),
    );
    await card
      .getByRole('tablist', { name: 'Этапы наладки' })
      .getByRole('tab', { name: /^\d?\s*Упаковка/ })
      .click();
    const packing = card.locator('#assembly-content');
    await expect(
      packing.getByText('повторная упаковка не требуется', { exact: false }),
    ).toBeVisible();
    for (const region of ['Перенос со стенда и вложения', 'Пломба комплекта'])
      await expect(packing.getByRole('region', { name: region })).toBeVisible();
    await expect(packing.getByText(stamp('Наладчик 2')).first()).toBeVisible();
    expect(await actions(packing), actor).toEqual([]);
    // Пройденные этапы до сервиса – с отметками исполнителя.
    const heads = await openStage(card, 'Головные устройства');
    await expect(heads.getByText(stamp('Наладчик 2')).first()).toBeVisible();
  }
});

for (const actor of ['w1', 'admin', 'engineer']) {
  test(`Сервис К13 501 у ${actor}: «Упаковка» – отметки снимка готовности, без действий`, async ({
    page,
  }) => {
    const card = await openCard(page, actor, 'a9');
    // Р-138: администратору – ещё шаг «Проверка монтажа».
    await expect(card.getByRole('tablist', { name: 'Этапы наладки' }).getByRole('tab')).toHaveCount(
      stages.length + (actor === 'admin' ? 1 : 0),
    );
    await card
      .getByRole('tablist', { name: 'Этапы наладки' })
      .getByRole('tab', { name: /^\d?\s*Упаковка/ })
      .click();
    const packing = card.locator('#assembly-content');
    for (const region of ['Перенос со стенда и вложения', 'Пломба комплекта'])
      await expect(packing.getByRole('region', { name: region })).toBeVisible();
    await expect(packing.getByText(stamp('Наладчик 1')).first()).toBeVisible();
    // Р-131: упаковка не повторяется – «Не требуется» и «Этап завершён», без «недоступен».
    await expect(card.locator('#stage-status-packing')).toHaveText('Не требуется');
    await expect(packing.getByText('Этап еще недоступен')).toHaveCount(0);
    await expect(packing.getByText('Этап завершён')).toBeVisible();
    expect(await actions(packing), actor).toEqual([]);
  });
}

test('Факты передачи – в шапке квартиры, вне карточки, только у переданного жителю', async ({
  page,
}) => {
  const handoff = page.getByRole('note', { name: 'Передача жителю' });
  let card = await openCard(page, 'rp', 'a7');
  await expect(handoff).toHaveText(/^Комплект принят жителем/);
  await expect(card.getByRole('note', { name: 'Передача жителю' })).toHaveCount(0);
  for (const row of ['a5', 'a6']) {
    card = await openCard(page, 'admin', row);
    await expect(handoff, row).toHaveCount(0);
  }
});
