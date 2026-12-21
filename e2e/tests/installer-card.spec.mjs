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
  await button(page, 'Открыть').click();
  return settledDrawer(page);
}
async function picture(page, file) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: 'test-results/installer-' + file + '.png',
    fullPage: file.startsWith('step-'),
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
    await expect(page.getByRole('banner', { name: 'Шапка кабинета' })).toBeVisible();
    await expect(
      drawer.locator('.finish-reason').filter({ hasText: /Сначала подтвердите шаг/ }),
    ).toHaveCount(0);
    await expect(
      drawer.getByText(/Демо-режим: запуск|Демо: запуск|Подключение устройства доступно на этапе/),
    ).toHaveCount(0);
    if (i === 3) {
      const item = drawer
        .locator('.flow-quality-item')
        .filter({ has: page.getByRole('spinbutton', { name: 'Физических на стенде' }) });
      const title = await item.locator('h3').boundingBox();
      const stats = await item.locator('.final-count-stats').boundingBox();
      const field = await item.locator('.final-count-input').boundingBox();
      const actions = await item.locator('.flow-quality-actions').boundingBox();
      expect(stats.y).toBeGreaterThan(title.y);
      expect(field.x).toBeGreaterThanOrEqual(stats.x);
      expect(actions.x).toBeGreaterThan(field.x);
      expect(await item.locator('h3').evaluate((n) => getComputedStyle(n).fontSize)).toBe('14px');
    }
    if (i === 1)
      await expect(drawer.getByRole('region', { name: 'Головная позиция H1' })).toContainText(
        'LAB-201-',
      );
    const badge = drawer.locator('.installer-stage-caption').getByText('Этап еще недоступен');
    if (i > 1) await expect(badge).toBeVisible();
    else await expect(badge).toHaveCount(0);
    await expect(
      drawer.getByText(/Можно просмотреть этап|Этап (проверки|упаковки) сейчас недоступен/i),
    ).toHaveCount(0);
    await expect(tab).toHaveAccessibleDescription(/^(Подтверждено|Текущий шаг|Не подтверждено)$/);
    if (i === 0)
      await expect(drawer.getByRole('columnheader', { name: 'Количество' })).toBeVisible();
    if (i === 1) {
      const panel = drawer.locator('.installer-position');
      await expect(panel.locator('.installer-identity code')).toHaveCSS('font-size', '14px');
      await expect(panel.locator('.installer-marking small').first()).toHaveCSS(
        'font-size',
        '12px',
      );
      await expect(button(panel, 'Напечатать наклейки')).toHaveCSS('height', '32px');
    }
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

async function expectControlsInside(row) {
  const bounds = await row.boundingBox();
  const boxes = await row.locator(':scope > *').evaluateAll((nodes) =>
    nodes.map((node) => {
      const r = node.getBoundingClientRect();
      return { x: r.x, y: r.y, right: r.right, bottom: r.bottom };
    }),
  );
  expect(boxes).toHaveLength(4);
  expect(Math.abs(boxes[0].x - bounds.x)).toBeLessThanOrEqual(1);
  for (const box of boxes) {
    expect(box.x).toBeGreaterThanOrEqual(bounds.x - 1);
    expect(box.right).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const overlapX = Math.min(a.right, b.right) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
      expect(overlapX > 1 && overlapY > 1).toBe(false);
    }
  }
  return boxes;
}

for (const width of [1440, 1024, 768, 390])
  test(
    'проверка клавиши и маркировка: блоки и перенос по ширине карточки, ' + width,
    async ({ page }) => {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.setViewportSize({ width, height: 1000 });
      await page.goto('/');
      await actor(page, 'Наладчик');
      const drawer = await open(page, '201');
      await expect(drawer.locator('.apartment-intro .apartment-meta')).toContainText('KIT-201');
      await expect(drawer.locator('.installer-delivery-badge')).toBeVisible();
      const back = button(drawer, 'Вернуться в реестр');
      await expect(button(drawer, 'Приостановить')).toHaveCSS(
        'height',
        await back.evaluate((n) => getComputedStyle(n).height),
      );
      await page.evaluate(() => document.fonts.ready);
      const caption = drawer.locator('.installer-tab-caption').first();
      const label = await caption.locator('span').boundingBox();
      const status = await caption.locator('small').boundingBox();
      expect(Math.abs(status.x - label.x)).toBeLessThanOrEqual(1);
      expect(status.y).toBeGreaterThanOrEqual(label.y + label.height - 1);
      await drawer.getByRole('tab', { name: 'Устройства', exact: true }).click();
      const channel = drawer.getByRole('region', { name: 'Канал Верхний свет', exact: true });
      const panel = drawer.locator('.installer-position');
      await expect(channel.getByRole('heading')).toHaveCount(1);
      await expect(panel.locator('.device-settings-stamp')).toHaveCSS('font-size', '12px');
      await expect(drawer.locator('.installer-step-head')).toHaveCSS('border-bottom-width', '0px');
      await expect(panel.getByRole('tab', { name: 'Состояние и история этапа' })).toHaveAttribute(
        'aria-expanded',
        'false',
      );
      await page.evaluate(() => document.fonts.ready);
      const raw = () => page.evaluate(() => localStorage.getItem('smarthome-sdds-registry-v1'));
      const before = await raw();
      const reaction = channel.locator('.channel-reaction');
      const controls = reaction.locator('.channel-control-row');
      const marking = panel.locator('.device-marking');
      const marks = marking.locator('.installer-mark-actions');
      const title = await channel.getByRole('heading').boundingBox();
      const hint = await reaction.locator(':scope > small').boundingBox();
      const actions = await controls.boundingBox();
      expect(hint.y).toBeGreaterThanOrEqual(title.y + title.height - 1);
      expect(actions.y).toBeGreaterThanOrEqual(hint.y + hint.height - 1);
      const markingTitle = await marking.locator(':scope > div').first().boundingBox();
      const markingActions = await marks.boundingBox();
      expect(markingActions.y).toBeGreaterThanOrEqual(markingTitle.y + markingTitle.height - 1);
      for (const row of [controls, marks]) {
        await expect(row).toHaveCSS('flex-wrap', 'wrap');
        await expectControlsInside(row);
      }
      if (width === 390) {
        const steps = drawer.getByRole('tablist', { name: 'Этапы наладки' });
        await expect(steps).toHaveAttribute('aria-orientation', 'vertical');
        await expect(steps).toHaveCSS('flex-direction', 'column');
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width + 1,
      );
      await panel.screenshot({
        path: 'test-results/channel-position-' + width + '.png',
        animations: 'disabled',
      });
      for (const row of [controls, marks]) {
        await row.evaluate((node) => {
          node.style.maxInlineSize = 'min(260px, 100%)';
        });
        const boxes = await expectControlsInside(row);
        expect(
          Math.max(...boxes.map((b) => b.y)) - Math.min(...boxes.map((b) => b.y)),
        ).toBeGreaterThan(3);
      }
      expect(await raw()).toBe(before);
      expect(errors).toEqual([]);
    },
  );

for (const width of [1440, 768, 390])
  test('оболочка, шаблоны и карточка менеджера: ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'Реестр квартир' })).toBeVisible();
    const filter = page.locator('.filters');
    await expect(filter.locator('.registry-query svg')).toBeVisible();
    await expect(filter.getByText('Поиск по реестру', { exact: true })).toHaveCount(0);
    await expect(filter.getByText('Статус комплекта', { exact: true })).toHaveCount(0);
    await actor(page, 'Наладчик');
    await page.evaluate(() => document.fonts.ready);
    // Р-119: поиск, Статус комплекта, Исполнитель, Шаблон, «Только мои», «Сбросить фильтры».
    // Одна строка на 1440; на узких экранах допустим перенос, но без выхода за экран.
    const boxes = await Promise.all(
      [
        filter.locator('.registry-query'),
        filter.getByRole('combobox', { name: 'Статус комплекта' }),
        filter.getByRole('combobox', { name: 'Исполнитель' }),
        filter.getByRole('combobox', { name: 'Шаблон' }),
        button(filter, 'Только мои'),
        button(filter, 'Сбросить фильтры'),
      ].map((n) => n.boundingBox()),
    );
    if (width >= 1440) {
      expect(
        Math.max(...boxes.map((b) => b.y + b.height / 2)) -
          Math.min(...boxes.map((b) => b.y + b.height / 2)),
      ).toBeLessThan(3);
      expect(boxes[0].width).toBeLessThan(400);
    }
    for (const b of boxes) expect(b.x + b.width).toBeLessThanOrEqual(width);
    await picture(page, 'registry-tech-' + width);
    await actor(page, 'Инженер');
    await expect(button(page, 'Импортировать список квартир')).toBeVisible();
    const black = await page.getByRole('button').evaluateAll((nodes) =>
      nodes
        .filter((n) => {
          if (!n.getClientRects().length) return false;
          const color = getComputedStyle(n).backgroundColor;
          return /^rgb\(/.test(color) && color.match(/\d+/g).every((value) => Number(value) < 55);
        })
        .map((n) => n.textContent),
    );
    expect(black).toEqual([]);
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
    // Р-138: у менеджера к пяти этапам добавляется шаг «Проверка монтажа».
    const stages = drawer.getByRole('tablist', { name: 'Этапы наладки' }).getByRole('tab');
    await expect(stages).toHaveCount(6);
    await expect(stages.last()).toHaveText(/Проверка монтажа/);
    await expect(drawer.getByRole('button', { name: 'Начать работу', exact: true })).toHaveCount(0);
    await picture(page, 'manager-' + width);
  });

for (const role of ['Наладчик', 'Администратор', 'РП интегратора'])
  test(
    'карточка внутри оболочки: прямая ссылка, обновление и история, ' + role,
    async ({ page }) => {
      await page.goto('/');
      await actor(page, role);
      const panel = await open(page, '201');
      const url = page.url();
      expect(new URL(url).hash).toMatch(/\/apartments\/[^/]+$/);
      await expect(page.locator('.cab-brand')).toBeInViewport();
      await expect(
        page
          .getByRole('banner', { name: 'Шапка кабинета' })
          .getByRole('combobox', { name: 'Выберите объект' }),
      ).toBeVisible();
      await expect(section(page, 'Квартиры')).toBeVisible();
      await expect(panel).not.toHaveAttribute('aria-modal', 'true');
      await page.goBack();
      await expect(page.getByRole('textbox', { name: 'Поиск квартир' })).toHaveValue('201');
      await page.goForward();
      await expect(panel).toBeVisible();
      await page.reload();
      await expect(panel).toBeVisible();
      await expect(page.locator('.role').getByRole('combobox')).toHaveValue(role);
      await page.goto('about:blank');
      await page.goto(url);
      await expect(panel).toBeVisible();
      await button(panel, 'Вернуться в реестр').click();
      await expect(page.getByRole('region', { name: 'Реестр квартир' })).toBeVisible();
    },
  );

for (const [worker, other] of [
  ['Наладчик', 'Наладчик 2 · Наладчик'],
  ['Наладчик 2 · Наладчик', 'Наладчик'],
])
  test('свободная, чужая и приостановленная квартиры: ' + worker, async ({ page }) => {
    await page.goto('/');
    await actor(page, worker);
    let panel = await open(page, '102');
    await button(panel, 'Взять квартиру себе').click();
    await expect(button(panel, 'Начать работу')).toBeVisible();
    await button(panel, 'Вернуться в реестр').click();
    await actor(page, other);
    panel = await open(page, '102');
    await expect(panel.getByRole('region', { name: 'Доступ к наладке' })).toContainText(
      'назначена другому наладчику',
    );
    await expect(button(panel, 'Начать работу')).toHaveCount(0);
    await expect(button(panel, 'Взять квартиру себе')).toHaveCount(0);
    await button(panel, 'Вернуться в реестр').click();
    await actor(page, worker);
    panel = await open(page, '202');
    if (worker === 'Наладчик') {
      // Чужая приостановленная: причину даёт одна плашка NOT_ASSIGNEE, строка доступа её не дублирует.
      const note = panel.getByRole('note', { name: 'Продолжить нельзя' });
      await expect(note).toHaveAttribute('data-code', 'NOT_ASSIGNEE');
      await expect(panel).not.toContainText('назначена другому наладчику');
      await expect(button(panel, 'Продолжить работу')).toHaveCount(0);
    } else {
      await button(panel, 'Продолжить работу').click();
      await expect(button(panel, 'Приостановить')).toBeVisible();
    }
  });
