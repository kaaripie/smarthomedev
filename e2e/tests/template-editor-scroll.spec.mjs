import { test, expect } from '@playwright/test';

const leftPane = (page) => page.getByRole('region', { name: 'Прокрутка структуры квартиры', exact: true });
const rightPane = (page) => page.getByRole('region', { name: 'Прокрутка настроек шаблона', exact: true });
const position = (pane) => pane.evaluate((node) => node.scrollTop);

async function overflow(pane) {
  await pane.evaluate((node) => {
    const filler = document.createElement('div');
    filler.style.height = '3000px';
    filler.setAttribute('data-scroll-fixture', '');
    node.append(filler);
  });
}

test('головное устройство: единственной вкладки «Основное» нет', async ({ page }) => {
  await page.goto('/#/objects/o1/templates/t1');
  const tree = page.getByRole('complementary', { name: 'Структура квартиры' });
  await tree.getByRole('button', { name: /^H1\s/ }).first().click();
  const card = page.getByTestId('device-card');
  await expect(card).toContainText('Головное устройство');
  await expect(card.getByRole('tab', { name: 'Основное', exact: true })).toHaveCount(0);
  await expect(card.getByRole('tablist')).toHaveCount(0);
});

test('колонки прокручиваются независимо колесом и с клавиатуры, без места под ползунок', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/objects/o1/templates/t1');
  const left = leftPane(page);
  const right = rightPane(page);
  await expect(left).toBeVisible();
  await expect(right).toBeVisible();
  await overflow(left);
  await overflow(right);
  const pageY = await page.evaluate(() => window.scrollY);
  const header = await page.locator('.te-head').boundingBox();
  await left.hover();
  await page.mouse.wheel(0, 400);
  await expect.poll(() => position(left)).toBeGreaterThan(0);
  expect(await position(right)).toBe(0);
  const leftY = await position(left);
  await right.hover();
  await page.mouse.wheel(0, 400);
  await expect.poll(() => position(right)).toBeGreaterThan(0);
  expect(await position(left)).toBe(leftY);
  expect(await page.evaluate(() => window.scrollY)).toBe(pageY);
  expect((await page.locator('.te-head').boundingBox()).y).toBe(header.y);
  for (const pane of [left, right]) {
    const geometry = await pane.evaluate((node) => ({
      gutter: node.offsetWidth - node.clientWidth,
      bottom: node.getBoundingClientRect().bottom,
      scrollable: node.scrollHeight > node.clientHeight,
    }));
    expect(geometry.scrollable).toBe(true);
    expect(geometry.gutter).toBe(0);
    expect(geometry.bottom).toBeLessThanOrEqual(900);
  }
  await left.focus();
  await page.keyboard.press('End');
  await expect.poll(() => position(left)).toBeGreaterThan(leftY);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => left.evaluate((node) => getComputedStyle(node).overflowY)).toBe('visible');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
