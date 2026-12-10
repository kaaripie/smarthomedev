import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Синтетические шаблоны; примеры не содержат контактных полей.
const FIXTURES = fileURLToPath(
  new URL('../../frontend/src/templates/fixtures/import/', import.meta.url),
);
// Playwright не смешивает пути и буферы в одном выборе: все файлы передаются содержимым.
const sample = (name) => ({
  name,
  mimeType: 'application/json',
  buffer: readFileSync(FIXTURES + name),
});
const broken = {
  name: 'broken.json',
  mimeType: 'application/json',
  buffer: Buffer.from('{"format": "salut-template-ui-v8.0", "template": {\n'),
};

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const dialog = (page) => page.getByRole('dialog');

async function chooseFiles(page, files) {
  const chooser = page.waitForEvent('filechooser');
  await button(page, 'Импорт файлов').click();
  await (await chooser).setFiles(files);
}

async function switchRole(page, role) {
  await page.locator('.role').getByRole('combobox').click();
  await page.getByRole('tree').getByText(role, { exact: true }).click();
  await expect(page.locator('.role').getByRole('combobox')).toHaveValue(role);
}

test('templates import: several JSON files → review → import selected drafts', async ({
  page,
}, info) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('link', { name: 'Шаблоны', exact: true }).click();
  await chooseFiles(page, [
    sample('studio.json'),
    sample('hall.json'),
    sample('unknown-model.json'),
    broken,
  ]);
  const review = dialog(page);
  await expect(review.getByRole('heading', { name: 'Импорт шаблонов' })).toBeVisible();
  await expect(review).toContainText(
    'Выбрано файлов: 4. Успешно прочитано: 2. Каждый файл создаст независимый черновик в выбранном объекте.',
  );
  await expect(review).toContainText('Студия у окна · исходная v3');
  await expect(review).toContainText('Устройств: 2 · сценариев: 1');
  await expect(review).toContainText('Неизвестная модель S1');
  await expect(review).toContainText('Файл не является корректным JSON');
  await expect(review).toContainText(
    'Существующие шаблоны не перезаписываются. Назначения квартир и реальные экземпляры не импортируются.',
  );
  await expect(review.getByRole('checkbox', { name: 'Импортировать broken.json' })).toBeDisabled();
  const hall = review.getByRole('checkbox', { name: 'Импортировать hall.json' });
  await expect(hall).toBeChecked();
  await hall.focus();
  await hall.press('Space');
  await expect(hall).not.toBeChecked();
  await review.screenshot({ path: info.outputPath('template-import-preview.png') });
  await button(review, 'Импортировать выбранные').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(
    page.getByRole('status').filter({ hasText: 'Импортировано черновиков: 1' }),
  ).toBeVisible();
  await expect(page.getByText('Студия у окна • импорт', { exact: true })).toBeVisible();
  // После перезагрузки видна своя независимая версия черновика.
  await page.reload();
  await expect(page.getByText('Студия у окна • импорт', { exact: true })).toBeVisible();

  // Только ошибочные файлы: подтверждения нет.
  await chooseFiles(page, [broken, sample('old-format.json')]);
  await expect(dialog(page)).toContainText('Успешно прочитано: 0');
  await expect(button(dialog(page), 'Импортировать выбранные')).toHaveCount(0);
  await button(dialog(page), 'Закрыть').click();
  expect(errors).toEqual([]);
});

test('templates: apartment count opens apartments, kit stage and delivery of the version', async ({
  page,
}) => {
  await page.goto('/#/objects/o1/templates');
  await page.getByRole('button', { name: /^Квартиры с версией v2: 5$/ }).click();
  const applied = dialog(page);
  await expect(applied.getByRole('heading', { name: 'Однокомнатная · v2' })).toBeVisible();
  await expect(applied).toContainText(
    'Применён к квартирам: 5. Учтено фактическое назначение этой версии; публикация других версий не меняет число.',
  );
  const rows = applied.locator('tbody tr');
  await expect(rows).toHaveCount(5);
  await expect(rows.filter({ hasText: '201' })).toContainText('В работе');
  await expect(rows.filter({ hasText: '401' })).toContainText('У жителя');
  await expect(rows.filter({ hasText: '302' })).toContainText('У застройщика');
  await expect(rows.filter({ hasText: '102' })).toContainText('Не отгружен');
});

test('templates: administrator has no import but can read the apartments of a version', async ({
  page,
}) => {
  await page.goto('/#/objects/o1/templates');
  await switchRole(page, 'Администратор');
  await page.goto('/#/objects/o1/templates');
  await expect(page.getByText('Однокомнатная').first()).toBeVisible();
  await expect(button(page, 'Импорт файлов')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Квартиры с версией v2: 5', exact: true }),
  ).toBeVisible();
});

test('РП интегратора: число квартир версии совпадает со списком только для чтения', async ({
  page,
}) => {
  await page.goto('/#/objects/o1/templates');
  await switchRole(page, 'РП интегратора');
  await page.goto('/#/objects/o1/templates');
  const count = page.getByRole('button', { name: /^Квартиры с версией v2: \d+$/ }).first();
  const n = Number(await count.innerText());
  expect(n).toBeGreaterThan(0);
  await count.click();
  const applied = dialog(page);
  await expect(applied.getByRole('heading', { name: 'Однокомнатная · v2' })).toBeVisible();
  await expect(applied.locator('tbody tr')).toHaveCount(n);
  await expect(applied.locator('tbody').getByRole('button')).toHaveCount(0);
  await button(applied, 'Закрыть').click();
  await expect(applied).toHaveCount(0);
});

test('templates import and apartments fit a 375 px screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/#/objects/o1/templates');
  await chooseFiles(page, [sample('studio.json'), broken]);
  const submit = button(dialog(page), 'Импортировать выбранные');
  await submit.scrollIntoViewIfNeeded();
  await expect(submit).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await submit.click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Импортировано черновиков: 1' }),
  ).toBeVisible();

  const count = page.getByRole('button', { name: /^Квартиры с версией v2: 5$/ });
  await count.scrollIntoViewIfNeeded();
  await count.click();
  await expect(dialog(page).locator('tbody tr')).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await button(dialog(page), 'Закрыть').click();
  await expect(dialog(page)).toHaveCount(0);
});
