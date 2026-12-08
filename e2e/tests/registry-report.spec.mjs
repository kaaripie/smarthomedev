import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { readZip } from '../../frontend/src/registry/zip-reader.mjs';

// «Сохранить отчёт» (v8.12 saveApartmentReport): файл содержит все доступные строки,
// вкладка/фильтры/выбор не ограничивают выгрузку; кнопка справа в заголовке реестра.
const cells = (xml) =>
  [...xml.matchAll(/<row r="(\d+)"[^>]*>(.*?)<\/row>/g)].map(([, , body]) =>
    [
      ...body.matchAll(
        /<c r="[A-Z]+\d+" s="\d"(?: t="inlineStr")?>(?:<v>([^<]*)<\/v>|<is><t xml:space="preserve">([^<]*)<\/t><\/is>)<\/c>/g,
      ),
    ].map(([, number, text]) => number ?? text),
  );

test('registry report downloads all accessible apartments regardless of filters', async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) window.__reportFile = this.download;
      return click.call(this);
    };
  });
  await page.goto('/');
  const save = page.getByRole('button', { name: 'Сохранить отчёт', exact: true });
  await expect(save).toHaveAttribute(
    'title',
    'Все доступные квартиры объекта, независимо от фильтров',
  );

  const heading = await page.locator('.page-heading').boundingBox();
  const role = await page.locator('.role').boundingBox();
  const button = await save.boundingBox();
  expect(button.x).toBeGreaterThan(heading.x + heading.width / 2);
  expect(button.x + button.width).toBeLessThanOrEqual(heading.x + heading.width + 1);
  expect(role.y + role.height).toBeLessThan(heading.y);

  const total = Number(
    (await page.getByRole('tab', { name: /^Все \(/ }).getAttribute('aria-label')).match(
      /\((\d+)\)$/,
    )[1],
  );
  await page.getByRole('tab', { name: /^Архив \(/ }).click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill('401');
  await save.focus();
  await expect(save).toBeFocused();
  const [download] = await Promise.all([page.waitForEvent('download'), save.press('Enter')]);

  const note = page.getByRole('status').filter({ hasText: 'Отчёт сохранён' });
  await expect(note).toHaveText(
    new RegExp(
      `^Отчёт сохранён: ${total} квартир · \\d{2}\\.\\d{2}\\.\\d{4}, \\d{2}:\\d{2}:\\d{2}`,
    ),
  );
  // Headless Chromium подменяет кириллическое имя на «download» — проверяем атрибут ссылки.
  expect(await page.evaluate(() => window.__reportFile)).toMatch(
    /^Квартиры-o1-\d{4}-\d{2}-\d{2}\.xlsx$/,
  );

  const files = readZip(new Uint8Array(await readFile(await download.path())));
  expect(files.size).toBe(7);
  for (const xml of files.values())
    expect(xml).not.toMatch(/<f(?:\s|>)|macroEnabled|vbaProject|TargetMode="External"/i);
  await download.saveAs(info.outputPath('registry-report.xlsx'));
  expect(files.get('xl/workbook.xml')).toMatch(/name="Квартиры".*name="Об отчёте"/);
  const [header, ...rows] = cells(files.get('xl/worksheets/sheet1.xml'));
  expect(header).toHaveLength(25);
  expect(header.slice(0, 5)).toEqual([
    'Дата и время снимка',
    'ID объекта',
    'Объект',
    'Внешний ID',
    'Квартира',
  ]);
  expect(rows).toHaveLength(total);
  expect(rows.map((row) => row[4])).toEqual([
    '101',
    '102',
    '201',
    '202',
    '301',
    '302',
    '401',
    '402',
    '501',
    '502',
  ]);
  expect(new Set(rows.map((row) => row[2]))).toEqual(
    new Set(['Объект 1 · Демонстрационный объект']),
  );
  const about = Object.fromEntries(cells(files.get('xl/worksheets/sheet2.xml')));
  expect(about['Квартир в отчёте']).toBe(String(total));
  expect(about['Состав отчёта']).toBe(
    'Все доступные квартиры объекта; вкладка, фильтры и галочки не ограничивают выгрузку.',
  );

  const path = info.outputPath('registry-report.png');
  await page.screenshot({ path, fullPage: false });
  await info.attach('registry-report', { path, contentType: 'image/png' });
});

test('tech can export its registry snapshot without assignment privileges or a persistent write', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('.role').getByRole('combobox').click();
  await page.getByRole('tree').getByText('Наладчик', { exact: true }).click();
  const before = await page.evaluate(() => localStorage.getItem('smarthome-sdds-registry-v1'));
  const save = page.getByRole('button', { name: 'Сохранить отчёт', exact: true });
  await expect(save).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Назначить наладчика', exact: true })).toHaveCount(
    0,
  );
  const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
  const files = readZip(new Uint8Array(await readFile(await download.path())));
  const about = Object.fromEntries(cells(files.get('xl/worksheets/sheet2.xml')));
  // Attribution now records the actual demo session, not a generic role label.
  expect(about['Пользователь']).toBe('Наладчик 1');
  expect(about['Квартир в отчёте']).toBe('10');
  expect(await page.evaluate(() => localStorage.getItem('smarthome-sdds-registry-v1'))).toBe(
    before,
  );
});
