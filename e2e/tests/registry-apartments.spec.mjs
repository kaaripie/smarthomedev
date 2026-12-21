import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { xlsxBytes } from '../../frontend/src/registry/xlsx.ts';
import { xlsxRows } from '../../frontend/src/registry/xlsx-read.ts';

// UC-02 (v8.12): «Добавить квартиру», «Импортировать список квартир», «Скачать шаблон импорта».
const button = (page, name) => page.getByRole('button', { name, exact: true });

async function pick(page, selector, label) {
  const box = page.locator(selector).getByRole('combobox');
  await box.click();
  await page.getByRole('tree').getByText(label, { exact: true }).click();
  await expect(box).toHaveValue(label);
}
const chooseRole = (page, label) => pick(page, '.role', label);
const chooseObject = (page, label) => pick(page, '.cab-objects', label);
const search = (page) => page.getByRole('textbox', { name: 'Поиск квартир', exact: true });
const registry = (page) => page.getByRole('region', { name: 'Реестр квартир', exact: true });
const toast = (page, role = 'status') => page.getByRole(role, { name: 'Уведомление' }).last();

// Р-02 (18.12): квартиры заводят инженер и администратор.
test('only the engineer and the admin can add or import apartments', async ({ page }) => {
  await page.goto('/');
  await expect(button(page, 'Добавить квартиру')).toBeVisible();
  await expect(button(page, 'Импортировать список квартир')).toBeVisible();
  await chooseRole(page, 'Администратор');
  await expect(button(page, 'Добавить квартиру')).toBeVisible();
  await expect(button(page, 'Импортировать список квартир')).toBeVisible();
  for (const label of ['РП интегратора', 'Наладчик', 'Менеджер застройщика']) {
    await chooseRole(page, label);
    await expect(page.getByRole('heading', { name: 'Квартиры', exact: true })).toBeVisible();
    await expect(button(page, 'Добавить квартиру')).toHaveCount(0);
    await expect(button(page, 'Импортировать список квартир')).toHaveCount(0);
  }
});

test('add apartment validates like v8.12 and creates a «Не готов к сборке» row', async ({
  page,
}, info) => {
  await page.goto('/');
  // Отмена не трогает фильтр; успешное добавление сбрасывает его (v8.12 resetList).
  await search(page).fill('401');
  await button(page, 'Добавить квартиру').click();
  await button(page.getByRole('dialog', { name: 'Добавить квартиру' }), 'Закрыть').click();
  await expect(search(page)).toHaveValue('401');
  await button(page, 'Добавить квартиру').click();
  const dialog = page.getByRole('dialog', { name: 'Добавить квартиру' });
  await expect(dialog.getByText('Объект 1 · Демонстрационный объект')).toBeVisible();
  const external = dialog.getByRole('textbox', { name: 'Внешний ID' });
  await expect(external).toHaveValue(/^[A-Z2-9]{8}$/);
  const id = await external.inputValue();
  await expect(dialog.getByRole('textbox', { name: 'Квартира' })).toBeFocused();
  await button(dialog, 'Добавить квартиру').click();
  await expect(
    page.getByRole('alert', { name: 'Уведомление' }).filter({ hasText: 'Укажите номер квартиры' }),
  ).toBeVisible();
  await expect(dialog.getByText('Укажите номер квартиры')).toHaveCount(0);
  await dialog.getByRole('textbox', { name: 'Квартира' }).fill('101');
  await button(dialog, 'Добавить квартиру').click();
  await expect(
    page
      .getByRole('alert', { name: 'Уведомление' })
      .filter({ hasText: 'Квартира 101 уже есть в объекте' }),
  ).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Квартира' }).fill('0601');
  await dialog.getByRole('spinbutton', { name: 'Этаж' }).fill('6');
  await dialog.getByRole('textbox', { name: 'Дополнительно' }).fill('Подъезд со двора');
  await page.screenshot({ path: info.outputPath('add-apartment.png') });
  await button(dialog, 'Добавить квартиру').click();
  await expect(dialog).toHaveCount(0);
  await expect(toast(page)).toHaveText(`Квартира 0601 добавлена · внешний ID ${id}`);
  await expect(page.getByText('Объект 1 · Демонстрационный объект · Квартир: 13')).toBeVisible();
  await expect(page.getByRole('tab', { name: /^В работе \(/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(search(page)).toHaveValue('');
  const created = registry(page).getByRole('row').filter({ hasText: '0601' });
  await expect(created).toContainText('Не готов к сборке');
  await expect(
    created.getByText('Этаж 6, секция 1, Подъезд со двора', { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByText('Объект 1 · Демонстрационный объект · Квартир: 13')).toBeVisible();
  await button(page, 'Добавить квартиру').click();
  await expect(dialog.getByRole('textbox', { name: 'Внешний ID' })).toHaveValue(/^[A-Z2-9]{8}$/);
  await dialog.getByRole('textbox', { name: 'Квартира' }).fill('0602');
  await dialog.getByRole('textbox', { name: 'Дополнительно' }).fill('Рядом с лифтом');
  await button(dialog, 'Добавить квартиру').click();
  await expect(dialog).toHaveCount(0);
  const withoutFloor = registry(page).getByRole('row').filter({ hasText: '0602' });
  await expect(withoutFloor.getByText('секция 1, Рядом с лифтом', { exact: true })).toBeVisible();
});

test('import previews rows on the server and creates only selected new apartments', async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) window.__lastFile = this.download;
      return click.call(this);
    };
  });
  await page.goto('/');
  await button(page, 'Импортировать список квартир').click();
  const dialog = page.getByRole('dialog', { name: 'Импортировать список квартир' });
  await expect(button(dialog, 'Импортировать выбранные')).toHaveCount(0);

  const [template] = await Promise.all([
    page.waitForEvent('download'),
    button(dialog, 'Скачать шаблон импорта').click(),
  ]);
  expect(await page.evaluate(() => window.__lastFile)).toBe('Шаблон-импорта-квартир.xlsx');
  expect((await xlsxRows(new Uint8Array(await readFile(await template.path()))))[0].values).toEqual(
    ['Квартира', 'Этаж', 'Секция', 'Дополнительно'],
  );
  await expect(toast(page)).toHaveText('Шаблон импорта сохранён');

  const file = dialog.getByLabel('Список квартир');
  await file.setInputFiles({ name: 'list.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
  await expect(toast(page, 'alert')).toHaveText('Выберите книгу .xlsx');
  await toast(page, 'alert').getByRole('img', { name: 'Закрыть уведомление' }).click();
  await file.setInputFiles({
    name: 'big.xlsx',
    mimeType: 'application/octet-stream',
    buffer: Buffer.alloc(10 * 1024 * 1024 + 1),
  });
  await expect(toast(page, 'alert')).toHaveText('Размер файла должен быть не больше 10 МБ');
  await toast(page, 'alert').getByRole('img', { name: 'Закрыть уведомление' }).click();
  await file.setInputFiles({
    name: 'broken.xlsx',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('x'),
  });
  await expect(
    page
      .getByRole('alert', { name: 'Уведомление' })
      .filter({ hasText: 'Файл не является корректной книгой .xlsx' }),
  ).toBeVisible();

  const book = xlsxBytes([
    {
      name: 'Квартиры',
      rows: [
        ['Квартира', 'Этаж', 'Секция', 'Дополнительно'],
        ['101', 1, 1, ''],
        ['040', 1, 1, ''],
        ['041', 2, '', 'Подъезд со двора'],
        ['042', 300, 1, ''],
        ['', '', '', ''],
        ['043', '', 51, ''],
      ],
      textColumns: [0, 3],
    },
  ]);
  await file.setInputFiles({
    name: 'Квартиры.xlsx',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(book),
  });
  await expect(dialog.getByRole('heading', { name: 'Результаты проверки' })).toBeVisible();
  await expect(dialog).toContainText('Квартиры.xlsx · новых: 2 · существующих: 1 · с ошибками: 2');
  await expect(dialog).toContainText('Уже существует');
  await expect(dialog).toContainText('Этаж — целое число от -10 до 200');
  await expect(dialog).toContainText('Секция — целое число от 1 до 50');
  await expect(dialog.getByRole('checkbox', { name: 'Импортировать строку 2' })).toBeDisabled();
  await expect(dialog.getByRole('checkbox', { name: 'Импортировать строку 3' })).toBeChecked();
  await dialog.getByRole('checkbox', { name: 'Импортировать строку 4' }).uncheck({ force: true });
  await page.screenshot({ path: info.outputPath('import-preview.png') });
  await info.attach('import-preview', {
    path: info.outputPath('import-preview.png'),
    contentType: 'image/png',
  });
  await button(dialog, 'Импортировать выбранные').click();
  await expect(dialog).toHaveCount(0);
  await expect(toast(page)).toHaveText('Импортировано квартир: 1');
  await expect(page.getByText('Объект 1 · Демонстрационный объект · Квартир: 13')).toBeVisible();
  await expect(
    registry(page)
      .getByRole('row')
      .filter({ hasText: '040' })
      .filter({ hasText: 'Не готов к сборке' }),
  ).toHaveCount(1);
});

test('v8.12: a rejected replacement file keeps the earlier preview of its own file', async ({
  page,
}) => {
  await page.goto('/');
  await button(page, 'Импортировать список квартир').click();
  const dialog = page.getByRole('dialog', { name: 'Импортировать список квартир' });
  const file = dialog.getByLabel('Список квартир');
  const book = (rows) =>
    Buffer.from(xlsxBytes([{ name: 'Л', rows: [['Квартира'], ...rows], textColumns: [0] }]));
  await file.setInputFiles({
    name: 'A.xlsx',
    mimeType: 'application/octet-stream',
    buffer: book([['901']]),
  });
  await expect(dialog).toContainText('A.xlsx · новых: 1');
  await file.setInputFiles({ name: 'B.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
  await expect(toast(page, 'alert')).toHaveText('Выберите книгу .xlsx');
  // Поле сброшено (тот же файл можно выбрать снова), предпросмотр подписан своим файлом.
  await expect(file).toHaveValue('');
  await expect(dialog).toContainText('A.xlsx · новых: 1');
  await file.setInputFiles({
    name: 'A.xlsx',
    mimeType: 'application/octet-stream',
    buffer: book([['902']]),
  });
  await expect(dialog).toContainText('A.xlsx · новых: 1');
  await expect(dialog).toContainText('902');
});

test('stale form and preview are rejected without a write or success toast', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await button(page, 'Добавить квартиру').click();
  const add = page.getByRole('dialog', { name: 'Добавить квартиру' });
  await expect(add.getByRole('textbox', { name: 'Внешний ID' })).toHaveValue(/^[A-Z2-9]{8}$/);
  // Во второй вкладке того же входа данные меняются.
  const other = await context.newPage();
  await other.goto('/');
  await button(other, 'Добавить квартиру').click();
  const second = other.getByRole('dialog', { name: 'Добавить квартиру' });
  await expect(second.getByRole('textbox', { name: 'Внешний ID' })).toHaveValue(/^[A-Z2-9]{8}$/);
  await second.getByRole('textbox', { name: 'Квартира' }).fill('950');
  await button(second, 'Добавить квартиру').click();
  await expect(second).toHaveCount(0);

  await add.getByRole('textbox', { name: 'Квартира' }).fill('951');
  await button(add, 'Добавить квартиру').click();
  await expect(
    page
      .getByRole('alert', { name: 'Уведомление' })
      .filter({ hasText: 'Данные изменились. Закройте форму и откройте её снова.' }),
  ).toBeVisible();
  await expect(button(add, 'Добавить квартиру')).toBeDisabled();
  await expect(toast(page)).toBeHidden();
  await button(add, 'Закрыть').click();
  await search(page).fill('951');
  await expect(registry(page).getByRole('row').filter({ hasText: '951' })).toHaveCount(0);
  await search(page).fill('');

  await button(page, 'Импортировать список квартир').click();
  const dialog = page.getByRole('dialog', { name: 'Импортировать список квартир' });
  await dialog.getByLabel('Список квартир').setInputFiles({
    name: 'C.xlsx',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(
      xlsxBytes([{ name: 'Л', rows: [['Квартира'], ['952']], textColumns: [0] }]),
    ),
  });
  await expect(dialog).toContainText('C.xlsx · новых: 1');
  await button(other, 'Добавить квартиру').click();
  await second.getByRole('textbox', { name: 'Квартира' }).fill('953');
  await expect(second.getByRole('textbox', { name: 'Внешний ID' })).toHaveValue(/^[A-Z2-9]{8}$/);
  await button(second, 'Добавить квартиру').click();
  await expect(second).toHaveCount(0);
  await button(dialog, 'Импортировать выбранные').click();
  await expect(
    page
      .getByRole('alert', { name: 'Уведомление' })
      .filter({ hasText: 'Данные изменились. Выберите файл снова для нового предпросмотра.' }),
  ).toBeVisible();
  await expect(button(dialog, 'Импортировать выбранные')).toHaveCount(0);
  await expect(toast(page)).toBeHidden();
});

test('second object: apartment is created only in object 2 and survives reload', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByText('Объект 1 · Демонстрационный объект · Квартир: 12')).toBeVisible();
  await chooseObject(page, 'Объект 2');
  await expect(page.getByText('Объект 2 · Квартир: 0')).toBeVisible();
  await button(page, 'Добавить квартиру').click();
  const dialog = page.getByRole('dialog', { name: 'Добавить квартиру' });
  await expect(dialog.getByText('Объект 2', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Внешний ID' })).toHaveValue(/^[A-Z2-9]{8}$/);
  // Номер 101 занят в объекте 1, но свободен в объекте 2.
  await dialog.getByRole('textbox', { name: 'Квартира' }).fill('101');
  await button(dialog, 'Добавить квартиру').click();
  await expect(toast(page)).toHaveText(/^Квартира 101 добавлена · внешний ID [A-Z2-9]{8}$/);
  await expect(page.getByText('Объект 2 · Квартир: 1')).toBeVisible();
  await page.reload();
  await chooseObject(page, 'Объект 2');
  await expect(page.getByText('Объект 2 · Квартир: 1')).toBeVisible();
  await chooseObject(page, 'Объект 1');
  await expect(page.getByText('Объект 1 · Демонстрационный объект · Квартир: 12')).toBeVisible();
});
