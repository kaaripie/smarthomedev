import { test, expect } from '@playwright/test';

// proto 8.12: showVersionReport (живой черновик без сохранения) и «Решения по квартирам» в шапке
// режима «Только чтение» (matrixWrite('template_assign') && hasVersionDecisions).
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const dialog = (page) => page.getByRole('dialog');
const actions = (page) => page.locator('.te-actions').first().getByRole('button').allInnerTexts();
const storage = (page) =>
  page.evaluate(() => Object.fromEntries(Object.entries(localStorage).sort()));

async function addRoom(page, name) {
  await button(page, '＋ Комната').click();
  await dialog(page).getByRole('textbox').first().fill(name);
  await button(dialog(page), 'Добавить').click();
}

async function asAdmin(page) {
  await page.locator('.role').getByRole('combobox').click();
  await page.getByRole('tree').getByText('Администратор', { exact: true }).click();
  await expect(page.locator('.role').getByRole('combobox')).toHaveValue('Администратор');
}

test('editor seam: «Отчёт изменений» показывает живой несохранённый черновик и ничего не пишет', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (question) => question.accept());
  await page.goto('/#/objects/o1/templates/t1');
  await button(page, 'Новая версия шаблона').click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
  expect(await actions(page)).toEqual([
    'Сохранить черновик',
    'Отчёт изменений',
    'Удалить черновик',
    'Опубликовать',
  ]);
  await button(page, 'Отчёт изменений').click();
  await expect(dialog(page).getByRole('cell', { name: 'Названия и размещение' })).toHaveCount(0);
  await button(dialog(page), 'Закрыть').click();

  await addRoom(page, 'Гардеробная');
  await expect(page.getByTestId('dirty-flag')).toHaveText('Есть несохранённые изменения');
  const before = await storage(page);
  await button(page, 'Отчёт изменений').click();
  const report = dialog(page);
  await expect(report.getByRole('heading', { name: 'Отчёт · Однокомнатная v3' })).toBeVisible();
  await expect(report.getByRole('cell', { name: 'Названия и размещение' })).toBeVisible();
  await expect(report.getByText('Обоснование выпуска: Заполняется при публикации')).toBeVisible();
  await button(report, 'Закрыть').click();
  expect(await storage(page)).toEqual(before);
  await expect(page.getByTestId('dirty-flag')).toHaveText('Есть несохранённые изменения');
  await expect(button(page, 'Решения по квартирам')).toHaveCount(0);

  // Ничего не сохранено: после перезагрузки (с согласием уйти) комнаты нет.
  await page.reload();
  await expect(page.getByText('Гардеробная')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('editor seam: «Решения по квартирам» в просмотре – инженеру, не администратору', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/#/objects/o1/templates/t1');
  await button(page, 'Новая версия шаблона').click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
  await addRoom(page, 'Кладовая');
  await button(page, 'Опубликовать').click();
  await dialog(page).getByRole('textbox').fill('Добавлена кладовая');
  await button(dialog(page), 'Опубликовать').click();
  await expect(page.getByText('v3 · Опубликованная версия')).toBeVisible();

  await expect(button(page, 'Решения по квартирам')).toBeVisible();
  const order = await actions(page);
  expect(order.slice(-2)).toEqual(['Отчёт изменений', 'Решения по квартирам']);
  expect(order.indexOf('Новая версия шаблона')).toBeLessThan(order.indexOf('Отчёт изменений'));
  await button(page, 'Решения по квартирам').click();
  const decisions = dialog(page);
  await expect(decisions.getByRole('heading', { name: 'Решения по квартирам · v3' })).toBeVisible();
  expect(await decisions.getByRole('row').count()).toBeGreaterThan(1);
  // Состояние – бейдж комплекта как в реестре; кнопки – табличные secondary в одну строку.
  const first = decisions.getByRole('row').nth(1);
  await expect(first.getByRole('group', { name: 'Статус комплекта' })).toBeVisible();
  const apply = first.getByRole('button', { name: 'Обновить', exact: true });
  const keep = first.getByRole('button', { name: 'Оставить как было', exact: true });
  const [a, k] = [await apply.boundingBox(), await keep.boundingBox()];
  expect(Math.abs(a.y - k.y)).toBeLessThan(1);
  expect(a.height).toBe(24);
  expect(k.height).toBe(24);
  const bg = (button) => button.evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(await bg(apply)).toBe(await bg(keep));
  await button(decisions, 'Закрыть').click();

  // Отчёт опубликованной версии – сохранённый, с обоснованием выпуска.
  await button(page, 'Отчёт изменений').click();
  await expect(dialog(page).getByText('Обоснование выпуска: Добавлена кладовая')).toBeVisible();
  await button(dialog(page), 'Закрыть').click();

  await asAdmin(page);
  await page.goto('/#/objects/o1/templates/t3');
  await expect(page.getByText('Только чтение')).toBeVisible();
  await expect(button(page, 'Отчёт изменений')).toBeVisible();
  await expect(button(page, 'Решения по квартирам')).toHaveCount(0);
  await expect(button(page, 'Новая версия шаблона')).toHaveCount(0);
  expect(errors).toEqual([]);
});
