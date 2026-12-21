import { mkdir } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { pickSelect } from '../helpers/select.mjs';
import { selectDemoActor } from '../helpers/demo-actor.mjs';

// Назначение шаблона квартире (три входа UI) и возврат семейства шаблонов из архива.
const KEY = 'smarthome-sdds-registry-v1';
const SHOTS = process.env.ASSIGN_SHOTS_DIR || '';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const toast = (page) => page.getByRole('status', { name: 'Уведомление' }).last();
// Уведомления раздела шаблонов – свой role="status" без имени.
const templatesToast = (page, text) => page.locator('.templates-toast').filter({ hasText: text });
const row = (page, number) =>
  page.evaluate(
    ([key, n]) => JSON.parse(localStorage.getItem(key)).rows.find((r) => r.number === n) || null,
    [KEY, number],
  );

async function shot(page, name) {
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function addApartment(page, number, floor, template) {
  await page.goto('/#/objects/o1/apartments');
  await button(page, 'Добавить квартиру').click();
  const dialog = page.getByRole('dialog', { name: 'Добавить квартиру' });
  await dialog.getByRole('textbox', { name: 'Квартира' }).fill(number);
  await dialog.getByRole('spinbutton', { name: 'Этаж' }).fill(floor);
  if (template) await pickSelect(dialog, 'Шаблон', template);
  return dialog;
}

test('«Добавить квартиру»: шаблон необязателен, выбранный назначается сразу', async ({ page }) => {
  let dialog = await addApartment(page, '601', '6');
  // Подпись «Шаблон» – того же кегля, что у соседних полей, поле на одной линии с соседним.
  const box = (name) =>
    dialog
      .locator('.registry-field')
      .filter({ hasText: name })
      .first()
      .evaluate((el) => {
        const label = el.querySelector('.field-label');
        return {
          font: getComputedStyle(label).fontSize,
          top: el.getBoundingClientRect().top,
          controlTop: el.lastElementChild.getBoundingClientRect().top,
        };
      });
  const [templateField, externalField] = [await box('Шаблон'), await box('Внешний ID')];
  expect(templateField.font).toBe(externalField.font);
  expect(templateField.top).toBe(externalField.top);
  expect(Math.abs(templateField.controlTop - externalField.controlTop)).toBeLessThanOrEqual(1);
  await expect(dialog.getByRole('combobox', { name: 'Шаблон', exact: true })).toHaveValue(
    'Без шаблона',
  );
  await button(dialog, 'Добавить квартиру').click();
  await expect(dialog).toHaveCount(0);
  expect((await row(page, '601')).tpl ?? null).toBeNull();

  dialog = await addApartment(page, '602', '6', 'Двухкомнатная');
  await shot(page, '01-add-apartment-template');
  await button(dialog, 'Добавить квартиру').click();
  await expect(dialog).toHaveCount(0);
  await expect(toast(page)).toContainText('Квартира 602 добавлена');
  await expect(toast(page)).toContainText('шаблон Двухкомнатная');
  const created = await row(page, '602');
  expect([created.tpl, created.version]).toEqual(['t2', 1]);

  // Р-106, Р-137: администратор тоже заводит квартиры и сразу назначает шаблон.
  await selectDemoActor(page, 'admin');
  await button(page, 'Добавить квартиру').click();
  dialog = page.getByRole('dialog', { name: 'Добавить квартиру' });
  await expect(dialog.getByRole('combobox', { name: 'Шаблон', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  // У РП интегратора нет права заводить квартиры и назначать шаблон.
  await selectDemoActor(page, 'rp');
  await expect(button(page, 'Добавить квартиру')).toHaveCount(0);
});

test('Карточка квартиры без шаблона: «Назначить шаблон» и подтверждение', async ({ page }) => {
  await page.goto('/#/objects/o1/apartments/a1');
  const section = page.getByRole('region', { name: 'Шаблон квартиры', exact: true });
  await expect(section.getByRole('heading', { name: 'Шаблон не назначен' })).toBeVisible();
  await shot(page, '02a-card-no-template');
  await button(section, 'Назначить шаблон').click();
  const dialog = page.getByRole('dialog', { name: 'Назначить шаблон' });
  await expect(button(dialog, 'Подтвердить назначение')).toBeDisabled();
  await dialog.getByRole('combobox', { name: 'Шаблон', exact: true }).click();
  await expect(page.getByRole('treeitem')).toHaveText(['Двухкомнатная', 'Однокомнатная']);
  await page.getByRole('treeitem', { name: 'Однокомнатная', exact: true }).click();
  await expect(dialog.getByText('Квартире 101 будет назначен шаблон Однокомнатная')).toBeVisible();
  await shot(page, '02-card-assign-template');
  await button(dialog, 'Подтвердить назначение').click();
  await expect(dialog).toHaveCount(0);
  await expect(section).toHaveCount(0);
  await expect(toast(page)).toHaveText('Квартире 101 назначен шаблон Однокомнатная');
  const assigned = await row(page, '101');
  expect([assigned.tpl, assigned.version]).toEqual(['t1', 2]);
  await shot(page, '03-card-after-assign');
});

test('Карточка с шаблоном и роли без права не показывают «Назначить шаблон»', async ({ page }) => {
  await page.goto('/#/objects/o1/apartments/a2');
  await expect(page.getByRole('heading', { name: /Квартира 102/ }).first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Шаблон квартиры' })).toHaveCount(0);
  // Р-106: администратор назначает шаблон из карточки, РП интегратора – нет.
  await selectDemoActor(page, 'admin');
  await page.goto('/#/objects/o1/apartments/a1');
  const section = page.getByRole('region', { name: 'Шаблон квартиры', exact: true });
  await expect(button(section, 'Назначить шаблон')).toBeVisible();
  await selectDemoActor(page, 'rp');
  await page.goto('/#/objects/o1/apartments/a1');
  await expect(page.getByText('Шаблон не назначен', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Шаблон квартиры' })).toHaveCount(0);
});

test('Редактор: «Назначить квартирам» – только квартиры без шаблона, «Выбрать все»', async ({
  page,
}) => {
  for (const [number, floor] of [
    ['601', '6'],
    ['602', '6'],
  ]) {
    const dialog = await addApartment(page, number, floor);
    await button(dialog, 'Добавить квартиру').click();
    await expect(dialog).toHaveCount(0);
  }
  await page.goto('/#/objects/o1/templates/t2');
  await expect(page.getByText('v1 · Опубликованная версия')).toBeVisible();
  await button(page, 'Назначить квартирам').click();
  const dialog = page.getByRole('dialog', { name: 'Назначить квартирам' });
  const list = dialog.getByRole('list', { name: 'Квартиры без шаблона' });
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await expect(list).toContainText('Квартира 101');
  await expect(list).toContainText('Квартира 601');
  await expect(list).toContainText('Квартира 602');
  await expect(list).not.toContainText('Квартира 102');
  await expect(button(dialog, 'Назначить')).toBeDisabled();
  await dialog.getByText('Выбрать все (3)', { exact: true }).click();
  await expect(button(dialog, 'Назначить (3)')).toBeEnabled();
  await shot(page, '04-editor-assign-apartments');
  await button(dialog, 'Назначить (3)').click();
  await expect(dialog).toHaveCount(0);
  await expect(templatesToast(page, 'Шаблон Двухкомнатная назначен квартирам: 3')).toBeVisible();
  for (const number of ['101', '601', '602']) expect((await row(page, number)).tpl).toBe('t2');

  await button(page, 'Назначить квартирам').click();
  await expect(
    page
      .getByRole('dialog', { name: 'Назначить квартирам' })
      .getByText('Все квартиры объекта уже с шаблоном'),
  ).toBeVisible();
  await shot(page, '05-editor-assign-empty');
});

test('Редактор: «Назначить квартирам» есть у администратора, нет у РП интегратора и в черновике', async ({
  page,
}) => {
  await page.goto('/#/objects/o1/templates/t1');
  await expect(button(page, 'Назначить квартирам')).toBeVisible();
  await button(page, 'Новая версия шаблона').click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
  await expect(button(page, 'Назначить квартирам')).toHaveCount(0);
  // Р-106: администратор в редакторе – только чтение, но назначает квартирам.
  await selectDemoActor(page, 'admin');
  await page.goto('/#/objects/o1/templates/t1');
  await expect(page.getByText(/Опубликованная версия/).first()).toBeVisible();
  await expect(button(page, 'Назначить квартирам')).toBeVisible();
  await expect(button(page, 'Новая версия шаблона')).toHaveCount(0);
  await selectDemoActor(page, 'rp');
  await page.goto('/#/objects/o1/templates/t1');
  await expect(page.getByText(/Опубликованная версия/).first()).toBeVisible();
  await expect(button(page, 'Назначить квартирам')).toHaveCount(0);
});

test('Р-133: «Решений по квартирам» нет, «Новая версия шаблона» – акцентная SDDS-кнопка', async ({
  page,
}) => {
  await page.goto('/#/objects/o1/templates/t1');
  const next = button(page, 'Новая версия шаблона');
  await expect(next).toBeVisible();
  await expect(button(page, 'Решения по квартирам')).toHaveCount(0);
  const color = await next.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(color).not.toMatch(/^rgba?\(0, 0, 0|^rgb\(8, 8, 8/);
  await shot(page, '06-editor-new-version-accent');
});

test('Возврат из архива: шаблон снова в общем списке и доступен для назначения', async ({
  page,
}) => {
  await page.goto('/#/objects/o1/templates');
  const family = page.getByRole('region', { name: 'Шаблон Однокомнатная', exact: true });
  await button(family, 'Архивировать').click();
  await button(page.getByRole('dialog', { name: 'Архивировать шаблон' }), 'Архивировать').click();
  await expect(family.getByText('Архивный', { exact: true })).toBeVisible();
  await expect(button(family, 'Архивировать')).toHaveCount(0);
  // У архивного семейства новой версии нет, пока его не вернули из архива.
  await expect(button(family, 'Новая версия')).toBeDisabled();
  await expect(button(family, 'Новая версия')).toHaveAccessibleDescription(
    'Сначала верните шаблон из архива',
  );
  await expect(family.getByText('Сначала верните шаблон из архива', { exact: true })).toBeVisible();
  await shot(page, '07-templates-archived');

  await selectDemoActor(page, 'admin');
  await page.goto('/#/objects/o1/templates');
  await expect(family.getByText('Архивный', { exact: true })).toBeVisible();
  await expect(button(family, 'Вернуть из архива')).toHaveCount(0);
  await selectDemoActor(page, 'engineer');
  await page.goto('/#/objects/o1/templates');

  await button(family, 'Вернуть из архива').click();
  await expect(
    templatesToast(
      page,
      'Шаблон «Однокомнатная» возвращён из архива. Его снова можно назначать квартирам',
    ),
  ).toBeVisible();
  await expect(family.getByText('Архивный', { exact: true })).toHaveCount(0);
  await expect(button(family, 'Архивировать')).toBeVisible();
  await expect(button(family, 'Новая версия')).toBeEnabled();
  await expect(family.getByText('Сначала верните шаблон из архива', { exact: true })).toHaveCount(
    0,
  );
  await expect(page.locator('.templates-family').first()).toHaveAccessibleName(
    'Шаблон Однокомнатная',
  );
  await shot(page, '08-templates-restored');

  await page.goto('/#/objects/o1/apartments/a1');
  await button(page.getByRole('region', { name: 'Шаблон квартиры' }), 'Назначить шаблон').click();
  await page.getByRole('combobox', { name: 'Шаблон', exact: true }).click();
  await expect(page.getByRole('treeitem', { name: 'Однокомнатная', exact: true })).toBeVisible();
});
