import { test, expect } from '@playwright/test';

// Окна добавления в шаблонах: курсор сразу в первом поле, кликать мышью не нужно.
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const tree = (page) => page.getByRole('complementary', { name: 'Структура квартиры' });

async function newDraft(page) {
  await page.goto('/#/objects/o1/templates/t1');
  await button(page, 'Новая версия шаблона').click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
}

test('«＋ Создать»: курсор в поле названия, ввод без клика', async ({ page }) => {
  await page.goto('/#/objects/o1/templates');
  await button(page, '＋ Создать').click();
  const field = page.getByRole('dialog').getByRole('textbox').first();
  await expect(field).toBeFocused();
  await page.keyboard.type('Курсор');
  await expect(field).toHaveValue('Курсор');
});

test('редактор: комната, группа и устройство открываются с фокусом в первом поле', async ({
  page,
}) => {
  await newDraft(page);

  await button(page, '＋ Комната').click();
  let modal = page.getByRole('dialog', { name: 'Добавить комнату' });
  const room = modal.getByRole('textbox').first();
  await expect(room).toBeFocused();
  await page.keyboard.type('Спальня');
  await expect(room).toHaveValue('Спальня');
  await button(modal, 'Закрыть').click();
  await expect(modal).toHaveCount(0);

  await button(tree(page), '＋ Группа').click();
  modal = page.getByRole('dialog', { name: 'Добавить группу' });
  const group = modal.getByRole('textbox', { name: 'Название группы' });
  await expect(group).toBeFocused();
  await page.keyboard.type('Весь свет');
  await expect(group).toHaveValue('Весь свет');
  await button(modal, 'Закрыть').click();
  await expect(modal).toHaveCount(0);

  // У устройства до выбора модели текстового поля нет: фокус на первом списке.
  await button(tree(page), '＋ Устройство').click();
  modal = page.getByRole('dialog', { name: 'Добавить устройство' });
  await expect(modal.getByRole('combobox', { name: 'Тип позиции', exact: true })).toBeFocused();
  await button(modal, 'Закрыть').click();
  await expect(modal).toHaveCount(0);
});
