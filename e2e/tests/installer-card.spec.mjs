import { test, expect } from '@playwright/test';
import { settledDrawer } from '../helpers/drawer.mjs';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const section = (page, name) =>
  page
    .getByRole('navigation', { name: 'Разделы объекта' })
    .getByRole('link', { name, exact: true });
async function actor(page, name) {
  await page.locator('.role').getByRole('combobox').click();
  await page.getByRole('tree').getByText(name, { exact: true }).click();
}
async function open(page, number) {
  await page.getByRole('tab', { name: /^Все \(/ }).click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(number);
  await button(page, 'Сведения').click();
  return settledDrawer(page);
}
async function picture(page, file) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: 'test-results/installer-' + file + '.png',
    animations: 'disabled',
  });
}
test('пять этапов новой демо-квартиры: осмотр без выполнения команд', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await actor(page, 'Наладчик');
  const drawer = await open(page, '201');
  await expect(
    drawer.getByRole('tab', { name: 'Головные устройства', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  const raw = () => page.evaluate(() => localStorage.getItem('smarthome-sdds-registry-v1'));
  const before = await raw();
  const stages = [
    'Подготовка',
    'Головные устройства',
    'Устройства',
    'Проверка комплекта',
    'Упаковка',
  ];
  for (const [i, name] of stages.entries()) {
    const tab = drawer.getByRole('tab', { name, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(drawer.getByRole('tabpanel')).toBeVisible();
    if (i === 1)
      await expect(drawer.getByRole('region', { name: 'Головная позиция H1' })).toContainText(
        'LAB-201-',
      );
    else await expect(drawer.getByText('Можно просмотреть этап.', { exact: false })).toBeVisible();
    if (i === 0)
      await expect(drawer.getByRole('columnheader', { name: 'Количество' })).toBeVisible();
    if (i === 2)
      await expect(
        drawer.getByRole('complementary', { name: 'Комнаты и устройства' }),
      ).toBeVisible();
    if (i === 4)
      await expect(
        drawer.getByRole('checkbox', { name: 'Пломба физически наклеена на коробку' }),
      ).toBeDisabled();
    await picture(page, 'step-' + (i + 1));
    expect(await raw()).toBe(before);
  }
  expect(errors).toEqual([]);
});
for (const width of [1440, 390])
  test('оболочка, шаблоны и карточка менеджера: ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'Реестр квартир' })).toBeVisible();
    await picture(page, 'registry-' + width);
    await section(page, 'Шаблоны').click();
    await expect(page.getByRole('heading', { name: 'Шаблоны', exact: true }).first()).toBeVisible();
    await picture(page, 'templates-' + width);
    await actor(page, 'Менеджер застройщика');
    await section(page, 'Квартиры').click();
    await page.getByRole('tab', { name: /У жителя/ }).click();
    await page
      .getByRole('row')
      .filter({ hasText: '401' })
      .getByRole('button', { name: /Сведения|Открыть/ })
      .click();
    const drawer = await settledDrawer(page);
    await expect(drawer.getByRole('heading', { name: 'Квартира 401', exact: true })).toBeVisible();
    await expect(drawer.getByRole('tablist', { name: 'Этапы наладки' })).toHaveCount(0);
    await picture(page, 'manager-' + width);
  });
