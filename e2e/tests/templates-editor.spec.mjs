import { test, expect } from '@playwright/test';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const dialog = (page) => page.getByRole('dialog');

async function addRoom(page, name) {
  await button(page, '＋ Комната').click();
  await dialog(page).getByRole('textbox').first().fill(name);
  await button(dialog(page), 'Добавить').click();
}

test('templates: list → new version → save → unsaved question → delete draft → back', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const questions = [];
  let answer = false;
  page.on('dialog', (question) => {
    questions.push(question.message());
    return answer ? question.accept() : question.dismiss();
  });

  await page.goto('/#/objects/o1/templates');
  await button(page, 'Открыть').first().click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t1$/);
  await expect(page.getByText('Только чтение')).toBeVisible();
  // Опубликованная версия: выпускать нечего, отчёт v2 доступен.
  await expect(button(page, 'Опубликовать')).toHaveCount(0);
  await expect(button(page, 'Отчёт изменений')).toBeVisible();

  await button(page, 'Новая версия шаблона').click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
  await addRoom(page, 'Кухня');
  await expect(page.getByTestId('dirty-flag')).toHaveText('Есть несохранённые изменения');
  await button(page, 'Сохранить черновик').click();
  await expect(page.getByTestId('dirty-flag')).toHaveText('');
  await page.reload();
  await expect(page.getByText('Кухня').first()).toBeVisible();

  await addRoom(page, 'Ванная');
  await page
    .getByRole('navigation', { name: 'Разделы объекта' })
    .getByRole('link', { name: 'Квартиры', exact: true })
    .click();
  await expect
    .poll(() => questions)
    .toEqual(['В черновике есть несохранённые изменения. Покинуть редактор без сохранения?']);
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
  await expect(page.getByText('Ванная').first()).toBeVisible();

  await button(page, 'Удалить черновик').click();
  await expect(dialog(page)).toContainText(
    'Удалить черновик «Однокомнатная», v3 вместе с несохранёнными изменениями?',
  );
  await expect(dialog(page)).toContainText(
    'Откроется опубликованная версия v2. Она и назначения квартир останутся без изменений.',
  );
  answer = true;
  await button(dialog(page), 'Удалить черновик').click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t1$/);
  await expect(page.getByRole('status').filter({ hasText: 'Черновик удалён' })).toHaveText(
    'Черновик удалён. Открыта опубликованная версия v2',
  );
  expect(questions).toHaveLength(1);

  await page
    .getByRole('navigation', { name: 'Разделы объекта' })
    .getByRole('link', { name: 'Шаблоны', exact: true })
    .click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates$/);
  await expect(page.getByRole('cell', { name: 'v3' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('templates: administrator opens versions read-only without editor actions', async ({
  page,
}) => {
  await page.goto('/#/objects/o1/templates');
  await page.locator('.role').getByRole('combobox').click();
  await page.getByRole('tree').getByText('Администратор', { exact: true }).click();
  await page.goto('/#/objects/o1/templates');
  await expect(button(page, '＋ Создать')).toHaveCount(0);
  await button(page, 'Открыть').first().click();
  await expect(page.getByText('Только чтение')).toBeVisible();
  for (const name of ['Новая версия шаблона', 'Сохранить черновик', 'Удалить черновик'])
    await expect(button(page, name)).toHaveCount(0);
});

test('templates editor fits a 375 px screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/#/objects/o1/templates/t1');
  await expect(page.getByText('Только чтение')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('templates: dirty draft blocks account and object switches until confirmed', async ({
  page,
}) => {
  const questions = [];
  let answer = false;
  page.on('dialog', (question) => {
    questions.push(question.message());
    return answer ? question.accept() : question.dismiss();
  });
  await page.goto('/#/objects/o1/templates');
  await button(page, '＋ Создать').click();
  await dialog(page).getByRole('textbox').fill('Черновик проверки');
  await button(dialog(page), 'Создать').click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
  await addRoom(page, 'Кладовая');

  // Отказ при смене аккаунта: аккаунт и черновик остаются.
  await page.locator('.role').getByRole('combobox').click();
  await page.getByRole('tree').getByText('Администратор', { exact: true }).click();
  await expect.poll(() => questions.length).toBe(1);
  await expect(page.locator('.role').getByRole('combobox')).toHaveValue('Инженер');
  await expect(page.getByTestId('dirty-flag')).toHaveText('Есть несохранённые изменения');
  await expect(page.getByText('Кладовая').first()).toBeVisible();

  // Отказ при смене объекта.
  await page.locator('.cab-objects').getByRole('combobox').click();
  await page.getByRole('tree').getByText('Объект 2', { exact: true }).click();
  await expect.poll(() => questions.length).toBe(2);
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
  await expect(page.getByTestId('dirty-flag')).toHaveText('Есть несохранённые изменения');

  // Отказ на «назад» браузера.
  await page.goBack();
  await expect.poll(() => questions.length).toBe(3);
  await expect(page.getByTestId('dirty-flag')).toHaveText('Есть несохранённые изменения');

  // Отказ на ссылке раздела: адрес и история не меняются.
  await page
    .getByRole('navigation', { name: 'Разделы объекта' })
    .getByRole('link', { name: 'Квартиры' })
    .click();
  await expect.poll(() => questions.length).toBe(4);
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
  await expect(page.getByTestId('dirty-flag')).toHaveText('Есть несохранённые изменения');

  // Согласие: вопрос один раз, новый аккаунт видит черновик только в режиме чтения.
  answer = true;
  await page.locator('.role').getByRole('combobox').click();
  await page.getByRole('tree').getByText('Администратор', { exact: true }).click();
  await expect(page.locator('.role').getByRole('combobox')).toHaveValue('Администратор');
  expect(questions).toHaveLength(5);
  await page.goto('/#/objects/o1/templates/t3');
  await expect(page.getByText('Только чтение')).toBeVisible();
  await expect(page.getByText('Кладовая')).toHaveCount(0);
  await expect(button(page, 'Сохранить черновик')).toHaveCount(0);
});

test('templates: publish a new version with report, reason and auto-update', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/#/objects/o1/templates/t1');
  await button(page, 'Новая версия шаблона').click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
  await addRoom(page, 'Кладовая');
  await button(page, 'Опубликовать').click();
  const modal = dialog(page);
  await expect(modal.getByRole('heading', { name: 'Выпуск версии v3' })).toBeVisible();
  await expect(modal.getByText('Изменения и категории работ')).toBeVisible();
  await expect(modal.getByRole('cell', { name: 'Названия и размещение' })).toBeVisible();
  await expect(
    modal.getByText(
      'Неначатые квартиры на предыдущих версиях этого шаблона обновятся автоматически. По остальным инженер принимает отдельное решение. Переданные жителю квартиры не изменяются.',
    ),
  ).toBeVisible();
  await button(modal, 'Опубликовать').click();
  await expect(
    page.getByRole('alert', { name: 'Уведомление' }).filter({ hasText: 'Обоснование обязательно' }),
  ).toBeVisible();
  await modal.getByRole('textbox').fill('Добавлена кладовая');
  await button(modal, 'Опубликовать').click();
  await expect(page.locator('.templates-toast')).toContainText(
    /Версия опубликована\. Автоматически обновлено: \d+/,
  );
  await expect(page.getByText('v3 · Опубликованная версия')).toBeVisible();
  await expect(button(page, 'Опубликовать')).toHaveCount(0);

  await page.goto('/#/objects/o1/templates');
  await button(page, 'Отчёт').first().click();
  await expect(
    dialog(page).getByRole('heading', { name: 'Отчёт · Однокомнатная v3' }),
  ).toBeVisible();
  await expect(dialog(page).getByText('Обоснование выпуска: Добавлена кладовая')).toBeVisible();
  await button(dialog(page), 'Закрыть').click();

  // UC-04: начатые квартиры ждут решения инженера.
  await button(page, 'Решения по квартирам').click();
  const decisions = dialog(page);
  await expect(decisions.getByRole('heading', { name: 'Решения по квартирам · v3' })).toBeVisible();
  const rows = decisions.getByRole('row');
  await expect(decisions.getByRole('cell', { name: '302', exact: true })).toHaveCount(0);
  const count = await rows.count();
  expect(count).toBeGreaterThan(1);
  await button(decisions, 'Оставить как было').first().click();
  await expect(dialog(page).getByText(/^Оставить v2 вместо v3\.$/)).toBeVisible();
  await button(dialog(page), 'Оставить как было').click();
  await expect(
    page.getByRole('alert', { name: 'Уведомление' }).filter({ hasText: 'Укажите обоснование' }),
  ).toBeVisible();
  await dialog(page).getByRole('textbox').fill('Согласовано с заказчиком');
  await button(dialog(page), 'Оставить как было').click();
  await expect(dialog(page).getByRole('row')).toHaveCount(count - 1);
  expect(errors).toEqual([]);
});

test('templates: administrator has no publish, report is read-only', async ({ page }) => {
  await page.goto('/#/objects/o1/templates');
  await page.locator('.role').getByRole('combobox').click();
  await page.getByRole('tree').getByText('Администратор', { exact: true }).click();
  await page.goto('/#/objects/o1/templates/t1');
  await expect(page.getByText('Только чтение')).toBeVisible();
  await expect(button(page, 'Опубликовать')).toHaveCount(0);
  await expect(button(page, 'Правка размещения')).toHaveCount(0);
  await button(page, 'Отчёт изменений').click();
  await expect(
    dialog(page).getByRole('heading', { name: 'Отчёт · Однокомнатная v2' }),
  ).toBeVisible();
});

test('layout revision: notices on real apartment cards, «Понятно» only hides the note', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/#/objects/o1/templates/t1');
  await button(page, 'Правка размещения').click();
  await button(page, 'L').click();
  await button(page, 'Опубликовать редакцию').click();
  await dialog(page).getByRole('textbox').first().fill('Уточнили план');
  await dialog(page)
    .getByRole('button', { name: /Опубликовать/ })
    .last()
    .click();
  await expect(dialog(page)).toHaveCount(0);

  const card = async (number) => {
    await page.goto('/#/objects/o1/apartments');
    await page
      .getByRole('tab', { name: /^Все/ })
      .or(page.getByRole('button', { name: /^Все/ }))
      .first()
      .click();
    await page
      .getByRole('row')
      .filter({ has: page.getByText(number, { exact: true }) })
      .first()
      .getByRole('button', { name: 'Открыть' })
      .click();
    return page.getByRole('region', { name: `Квартира ${number}`, exact: true });
  };
  let panel = await card('201');
  await expect(panel.getByText('Размещение обновлено до v2.1', { exact: true })).toBeVisible();
  await expect(panel.getByText('Размер ярлыков: M → L')).toBeVisible();
  await button(panel, 'Понятно').click();
  await expect(panel.getByText('Размещение обновлено до v2.1', { exact: true })).toHaveCount(0);
  await expect(panel.getByText('v2', { exact: true })).toBeVisible();

  await button(panel, 'Вернуться в реестр').click();
  panel = await card('302');
  await expect(
    panel.getByText(
      'В шаблоне вышла более поздняя редакция размещения v2.1, в этом комплекте — v2. Комплект автоматически не меняется: он уже отгружен. Изменения: Размер ярлыков: M → L.',
    ),
  ).toBeVisible();
  await expect(button(panel, 'Понятно')).toHaveCount(0);
  expect(errors).toEqual([]);
});
