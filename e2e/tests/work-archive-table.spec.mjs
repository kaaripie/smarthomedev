import { test, expect } from '@playwright/test';

const headers = ['Квартира', 'Работа', 'Тип', 'Статус', 'Участники', 'Период, МСК', 'Основание'];

async function openWorks(page, width) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/');
  await page.locator('.role').getByRole('combobox').click();
  await page.getByRole('tree').getByText('РП интегратора', { exact: true }).click();
  await page.getByRole('link', { name: 'Работы', exact: true }).click();
  const table = page.getByRole('table', { name: 'Реестр работ' });
  await expect(table).toBeVisible();
  return table;
}
const rowOf = (table, id) =>
  table.getByRole('row').filter({
    has: table.page().getByRole('button', { name: new RegExp('^Раскрыть ' + id + ' ·') }),
  });

for (const width of [1280, 1440]) {
  test(`Работы: состав столбцов и ширины без обрезки при ${width}px`, async ({ page }) => {
    const table = await openWorks(page, width);
    await expect(table.getByRole('columnheader')).toHaveText(headers);
    await expect(table.getByRole('columnheader', { name: 'Вид работ' })).toHaveCount(0);
    const layout = await table.evaluate((el) => {
      const wrap = el.closest('.table-wrap');
      const heads = [...el.querySelectorAll('thead th')].map(
        (th) => th.getBoundingClientRect().width,
      );
      const leaves = [...el.querySelectorAll('td *')].filter((n) => !n.children.length);
      const lineHeight = (n) => parseFloat(getComputedStyle(n).lineHeight);
      return {
        scroll: wrap.scrollWidth - wrap.clientWidth,
        widest: heads.indexOf(Math.max(...heads)),
        count: heads.length,
        clipped: leaves.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent),
        // Все ячейки, кроме «Основания», – строки без переноса.
        wrapped: [...el.querySelectorAll('tbody td:not(:last-child) *')]
          .filter((n) => !n.children.length && n.textContent.trim())
          .filter((n) => n.getBoundingClientRect().height > lineHeight(n) * 1.5)
          .map((n) => n.textContent),
        // «Основание» переносится только по пробелам, слово не разрывается.
        broken: [...el.querySelectorAll('tbody td:last-child *')]
          .filter((n) => !n.children.length)
          .filter(
            (n) =>
              ['anywhere', 'break-word'].includes(getComputedStyle(n).overflowWrap) ||
              getComputedStyle(n).wordBreak === 'break-all',
          )
          .map((n) => n.textContent),
      };
    });
    expect(layout).toEqual({
      scroll: 0,
      widest: headers.length - 1,
      count: headers.length,
      clipped: [],
      wrapped: [],
      broken: [],
    });
  });
}

test('Работы: начатая работа – исходный статус, ссылка на квартиру, период в две строки, без фактического объёма', async ({
  page,
}) => {
  const table = await openWorks(page, 1440);
  const row = rowOf(table, 'SRV-103');
  const cells = row.getByRole('cell');
  await expect(cells.nth(1)).toContainText('Место: Квартира');
  await expect(cells.nth(2)).toHaveText('Сервис');
  await expect(cells.nth(3)).toHaveText('Исполняется');
  const period = cells.nth(5).locator('.work-stamp');
  await expect(period).toHaveText(['Начало: 26.11.2026, 10:40', 'Конец: не завершена']);
  const [first, second] = await period.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().top),
  );
  expect(second).toBeGreaterThan(first);
  await expect(cells.last()).toHaveText('Не срабатывает датчик протечки в ванной.');
  await expect(row.getByRole('group', { name: 'Фактический объём' })).toHaveCount(0);
  const link = cells.first().getByRole('link', { name: 'Открыть квартиру 501', exact: true });
  await expect(link).toHaveText('501');
  await link.click();
  await expect(page).toHaveURL(/#\/objects\/[^/]+\/apartments\/a9$/);
  await expect(
    page.getByRole('heading', { name: 'Квартира 501', level: 2, exact: true }),
  ).toBeVisible();
});

test('Работы: завершённая работа – номер квартиры текстом, фактический объём под основанием', async ({
  page,
}) => {
  const table = await openWorks(page, 1440);
  const row = rowOf(table, 'SRV-101');
  const cells = row.getByRole('cell');
  await expect(cells.nth(3)).toHaveText('Завершена');
  await expect(cells.first().getByRole('link')).toHaveCount(0);
  await expect(cells.first()).toHaveText('302');
  await expect(cells.nth(5).locator('.work-stamp')).toHaveText([
    'Начало: 19.11.2026, 09:30',
    'Конец: 19.11.2026, 13:10',
  ]);
  const basis = cells.last();
  await expect(basis).toContainText('Перенастроить сценарий «Ухожу» после замены датчика двери.');
  const fact = basis.getByRole('group', { name: 'Фактический объём' });
  await expect(fact).toHaveText(
    'Фактический объёмСценарий перенастроен, связанные проверки пройдены повторно.',
  );
  const reason = basis.getByText('Перенастроить сценарий «Ухожу» после замены датчика двери.', {
    exact: true,
  });
  expect((await fact.boundingBox()).y).toBeGreaterThan((await reason.boundingBox()).y);
  // Отклонённая работа тоже завершена: квартира не ссылка, фактического объёма нет.
  const rejected = rowOf(table, 'SRV-102');
  await expect(rejected.getByRole('link')).toHaveCount(0);
  await expect(rejected.getByRole('group', { name: 'Фактический объём' })).toHaveCount(0);
  await row.getByRole('button', { name: /^Раскрыть SRV-101/ }).click();
  await expect(table.page().getByRole('region', { name: 'Подробности SRV-101' })).toContainText(
    'Фактический объём',
  );
});
