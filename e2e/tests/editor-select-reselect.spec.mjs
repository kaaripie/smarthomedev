// Повторный выбор уже выбранного пункта в SDDS Select (баг заказчика 14.12.2026).
// SDDS по умолчанию снимает выбор при клике по выбранному пункту и вызывает onChange('').
// В «Добавить устройство» это давало тип '' и бесконечный ререндер (React #301) – белая
// страница всего кабинета. Здесь же: списки в модалках не обрезаются, модалки непрозрачны.
import { test, expect } from '@playwright/test';
import { pickSelect } from '../helpers/select.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const tree = (page) => page.getByRole('complementary', { name: 'Структура квартиры' });

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

async function newDraft(page) {
  await page.goto('/#/objects/o1/templates/t1');
  await button(page, 'Новая версия шаблона').click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
}

async function openAddDevice(page) {
  await button(tree(page), '＋ Устройство').click();
  const modal = page.getByRole('dialog', { name: 'Добавить устройство' });
  await expect(modal).toBeVisible();
  return modal;
}

/** Открывает список и кликает по уже выбранному пункту; значение поля не должно измениться. */
async function reselectCurrent(page, combobox) {
  const before = await combobox.inputValue();
  await combobox.click();
  const list = page.getByRole('tree');
  await expect(list).toBeVisible();
  const current = list.locator('[role="treeitem"][aria-selected="true"]');
  if ((await current.count()) === 1) await current.click();
  else await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(combobox).toHaveValue(before);
  return before;
}

/** Повторный выбор во всех доступных полях-списках области. */
async function reselectAll(page, scope) {
  const boxes = scope.getByRole('combobox');
  const n = await boxes.count();
  const seen = [];
  for (let i = 0; i < n; i += 1) {
    const box = boxes.nth(i);
    if (!(await box.isEnabled())) continue;
    seen.push(await reselectCurrent(page, box));
  }
  return seen;
}

/** Список открыт поверх модалки целиком: не внутри прокручиваемого окна и не за краем экрана. */
async function expectListNotClipped(page) {
  const list = page.getByRole('tree');
  await expect(list).toBeVisible();
  const box = await list.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const inDialog = Boolean(el.closest('[role="dialog"]'));
    const items = [...el.querySelectorAll('[role="treeitem"]')];
    const first = items[0].getBoundingClientRect();
    const hit = document.elementFromPoint(first.left + 8, first.top + first.height / 2);
    return {
      top: r.top,
      bottom: r.bottom,
      inDialog,
      firstVisible: Boolean(hit && el.contains(hit)),
      scrollable:
        el.scrollHeight <= el.clientHeight + 1 || getComputedStyle(el).overflowY !== 'visible',
    };
  });
  expect(box.inDialog, 'список вынесен из модалки в портал').toBe(false);
  expect(box.top).toBeGreaterThanOrEqual(0);
  expect(box.bottom).toBeLessThanOrEqual(await page.evaluate(() => innerHeight));
  expect(box.firstVisible, 'первый пункт не перекрыт и не обрезан').toBe(true);
  expect(box.scrollable, 'длинный список прокручивается внутри себя').toBe(true);
}

async function expectOpaqueDialog(modal) {
  const bg = await modal.evaluate((el) => getComputedStyle(el).backgroundColor);
  const alpha = bg.startsWith('rgba') ? Number(bg.split(',').at(-1).replace(')', '')) : 1;
  expect(alpha, 'фон модалки ' + bg).toBe(1);
}

test('редактор: повторный выбор того же типа в «Добавить устройство» не роняет кабинет', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await newDraft(page);
  const modal = await openAddDevice(page);
  const type = modal.getByRole('combobox', { name: 'Тип позиции', exact: true });
  await expect(type).toHaveValue('Выключатель');

  await type.click();
  await page.getByRole('treeitem', { name: 'Выключатель', exact: true }).click();

  await expect(modal).toBeVisible();
  await expect(type).toHaveValue('Выключатель');
  await expect(modal.getByRole('combobox', { name: 'Модель', exact: true })).toBeVisible();
  await expect(tree(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test('редактор: повторный выбор в полях диалогов и карточки не меняет значение', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await newDraft(page);

  // «Добавить устройство»: тип, модель, комната.
  let modal = await openAddDevice(page);
  await pickSelect(modal, 'Тип позиции', 'Розетка');
  const model = modal.getByRole('combobox', { name: 'Модель', exact: true });
  await model.click();
  await page.getByRole('tree').getByRole('treeitem').first().click();
  await expect(modal.getByRole('combobox', { name: 'Комната', exact: true })).toBeVisible();
  const values = await reselectAll(page, modal);
  expect(values.length).toBeGreaterThanOrEqual(3);
  expect(values[0]).toBe('Розетка');
  await button(modal, 'Закрыть').click();
  await expect(modal).toHaveCount(0);

  // «Добавить группу»: комната и первое устройство.
  await button(tree(page), '＋ Группа').click();
  modal = page.getByRole('dialog', { name: 'Добавить группу' });
  await pickSelect(modal, 'Комната группы', 'Гостиная');
  await pickSelect(modal, 'Устройство 1', 'Верхний свет · S1 · Гостиная');
  await reselectAll(page, modal);
  await expect(modal.getByRole('combobox', { name: 'Комната группы' })).toHaveValue('Гостиная');
  await expect(modal.getByRole('combobox', { name: 'Устройство 1' })).toHaveValue(
    'Верхний свет · S1 · Гостиная',
  );
  await button(modal, 'Закрыть').click();
  await expect(modal).toHaveCount(0);

  // Карточка устройства в редакторе: модель, комната, настройки.
  await tree(page)
    .getByRole('button', { name: /Верхний свет/ })
    .first()
    .click();
  const card = page.locator('.te-main, main').first();
  const before = await page.getByTestId('dirty-flag').textContent();
  const cardValues = await reselectAll(page, card);
  expect(cardValues.length).toBeGreaterThan(0);
  await expect(page.getByTestId('dirty-flag')).toHaveText(before ?? '');
  expect(errors).toEqual([]);
});

test('модалки редактора: выпадающие списки не обрезаются окном', async ({ page }) => {
  const errors = watchErrors(page);
  await newDraft(page);
  const modal = await openAddDevice(page);
  await expectOpaqueDialog(modal);
  await modal.getByRole('combobox', { name: 'Тип позиции', exact: true }).click();
  await expectListNotClipped(page);
  // Последний пункт длинного списка достижим прокруткой самого списка.
  const last = page.getByRole('tree').getByRole('treeitem').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(modal).toBeVisible();

  await pickSelect(modal, 'Тип позиции', 'Розетка');
  await modal.getByRole('combobox', { name: 'Модель', exact: true }).click();
  await page.getByRole('tree').getByRole('treeitem').first().click();
  await modal.getByRole('combobox', { name: 'Комната', exact: true }).click();
  await expectListNotClipped(page);
  await page.getByRole('treeitem', { name: 'Гостиная', exact: true }).click();
  await expect(modal.getByRole('combobox', { name: 'Комната', exact: true })).toHaveValue(
    'Гостиная',
  );
  await button(modal, 'Закрыть').click();

  await button(tree(page), '＋ Группа').click();
  const group = page.getByRole('dialog', { name: 'Добавить группу' });
  await group.getByRole('combobox', { name: 'Комната группы', exact: true }).click();
  await expectListNotClipped(page);
  await page.keyboard.press('Escape');
  await button(group, 'Закрыть').click();

  await button(tree(page), '＋ Комната').click();
  const room = page.getByRole('dialog', { name: 'Добавить комнату' });
  await expectOpaqueDialog(room);
  expect(errors).toEqual([]);
});

test('модалки: «Добавить квартиру» непрозрачна', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/#/objects/o1/apartments');
  await button(page, 'Добавить квартиру').click();
  const modal = page.getByRole('dialog', { name: 'Добавить квартиру' });
  await expect(modal).toBeVisible();
  await expectOpaqueDialog(modal);
  await button(modal, 'Закрыть').click();
  await expect(modal).toHaveCount(0);
  expect(errors).toEqual([]);
});
