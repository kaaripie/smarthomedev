import { test, expect } from '@playwright/test';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const section = (page, name) =>
  page
    .getByRole('navigation', { name: 'Разделы объекта' })
    .getByRole('link', { name, exact: true });
async function pick(page, selector, name) {
  await selector.getByRole('combobox').click();
  await page.getByRole('tree').getByText(name, { exact: true }).click();
}
const actor = (page, name) => pick(page, page.locator('.role'), name);
const object = (page, name) => pick(page, page.locator('.cab-objects'), name);

test('main shell: role and object switches reach object edit and authorized team revoke', async ({
  page,
}, info) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await actor(page, 'Администратор');
  await object(page, 'Объект 2');
  await section(page, 'Об объекте').click();
  await page.getByRole('textbox', { name: 'Наименование объекта' }).fill('Объект 2 · участок А');
  await button(page, 'Сохранить').click();
  await expect(page.getByRole('heading', { name: 'Объект 2 · участок А' })).toBeVisible();
  await section(page, 'Пользователи').click();
  // Р-118 (18.12): администратор управляет РП интегратора, инженеров ведёт РП.
  const row = page.getByRole('row').filter({ hasText: 'rp@demo.invalid' });
  await row.getByRole('button', { name: 'Роли аккаунта' }).click();
  await expect(page.getByRole('dialog')).toContainText('РП Демо');
  await button(page, 'Закрыть').click();
  await page.screenshot({ path: info.outputPath('cabinet-team.png') });
  await row.getByRole('button', { name: 'Убрать из объекта' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Убрать', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Состав команды обновлён' }),
  ).toBeVisible();
  await expect(row).toHaveCount(0);
  await actor(page, 'РП интегратора');
  await expect(page.locator('.cab-objects').getByRole('combobox')).toHaveValue('Объект 1');
  await page.goto('/#/objects/o2/users');
  await expect(page.getByRole('heading', { name: 'Раздел недоступен' })).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('main registry: mixed selection reviews, exact handover, history and developer-only scope', async ({
  page,
}, info) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await actor(page, 'РП интегратора');
  for (const number of ['101', '301']) {
    const box = page.getByRole('checkbox', { name: 'Выбрать квартиру ' + number, exact: true });
    await box.focus();
    await box.press('Space');
    await expect(box).toBeChecked();
  }
  await button(page, 'Подготовить передачу застройщику').click();
  await expect(page.getByRole('region', { name: 'Подготовить передачу' })).toContainText(
    'Доступно: 1. Исключено: 1',
  );
  await button(page, 'К отгрузке (1)').click();
  const shipments = page.getByRole('region', { name: 'Отгрузки', exact: true });
  const refresh = shipments.getByRole('button', { name: 'Обновить данные' });
  const title = shipments.getByRole('heading', { name: 'Отгрузки', exact: true });
  const subtitle = shipments.locator('header').getByText(/^Объект 1 · Отгружено комплектов: \d+$/);
  await expect(subtitle).toBeVisible();
  const before = Number((await subtitle.innerText()).split(': ').at(-1));
  const after = `Объект 1 · Отгружено комплектов: ${before + 1}`;
  const headingBox = await title.boundingBox(),
    refreshBox = await refresh.boundingBox();
  expect(refreshBox.x).toBeGreaterThan(headingBox.x + headingBox.width);
  expect(
    Math.abs(refreshBox.y + refreshBox.height / 2 - headingBox.y - headingBox.height / 2),
  ).toBeLessThan(2);
  await expect(
    page
      .getByRole('table', { name: 'Готовые комплекты' })
      .getByRole('checkbox', { name: 'Выбрать комплект квартиры 301' }),
  ).toBeChecked();
  await page.screenshot({ path: 'test-results/shipments-selected.png' });
  await button(page, 'Оформить отгрузку').click();
  await page.getByLabel('Основание передачи').fill('Демоакт №4');
  const date = page.getByRole('textbox', { name: 'Дата передачи', exact: true });
  await expect(date).toHaveValue(/^\d{2}\.\d{2}\.\d{4}$/);
  await date.click();
  await page.getByRole('grid').getByRole('gridcell').filter({ hasText: /^15$/ }).first().click();
  await expect(date).toHaveValue(/^15\.\d{2}\.\d{4}$/);
  await date.fill('29.02.2028');
  await expect(date).toHaveValue('29.02.2028');
  await button(page, 'Проверить список').click();
  await expect(page.getByRole('table', { name: 'Передаваемые комплекты' })).toContainText('301');
  await page.screenshot({ path: info.outputPath('cabinet-shipment.png') });
  await button(page, 'Подтвердить передачу').click();
  await expect(page.getByRole('table', { name: 'История отгрузок' })).toContainText('Демоакт №4');
  await expect(
    page
      .getByRole('table', { name: 'История отгрузок' })
      .getByRole('row')
      .filter({ hasText: 'Демоакт №4' }),
  ).toContainText('29.02.2028');
  await expect(subtitle).toHaveText(after);
  await actor(page, 'Администратор');
  await expect(page.getByRole('table', { name: 'История отгрузок' })).toContainText('Демоакт №4');
  await expect(subtitle).toHaveText(after);
  await expect(button(page, 'Оформить отгрузку')).toHaveCount(0);
  await section(page, 'Квартиры').click();
  // Р-95 (18.12): у администратора реестр интегратора – переданная 301 и неотгруженная 101 во «Все».
  await page.getByRole('tab', { name: /^Все/ }).click();
  const table = page.getByRole('region', { name: 'Реестр квартир' }).getByRole('table');
  await expect(table).toContainText('301');
  await expect(table).toContainText('101');
  // v8.12 apartmentTable: devPick — администратор выбирает квартиры для назначения ответственного.
  await expect(
    table.getByRole('checkbox', { name: 'Выбрать квартиру 301', exact: true }),
  ).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('templates change in a single object, persist and are read-only for the project lead', async ({
  page,
}, info) => {
  await page.goto('/');
  await object(page, 'Объект 2');
  await section(page, 'Шаблоны').click();
  await button(page, '＋ Создать').click();
  const modal = page.getByRole('dialog');
  await modal.getByRole('textbox').fill('Квартира студия');
  await modal.getByRole('button', { name: 'Создать', exact: true }).click();
  // 8.12 newTemplate(): после создания сразу openEditor(id) – черновик v1 нового семейства.
  await expect(page).toHaveURL(/#\/objects\/[^/]+\/templates\/[^/]+$/);
  const objectPath = new URL(page.url()).hash.split('/templates/')[0];
  await expect(page.getByRole('heading', { name: 'Структура квартиры' })).toBeVisible();
  await expect(page.getByText('Квартира студия').first()).toBeVisible();
  // Назад к списку того же объекта – через раздел «Шаблоны» (кнопки «← Реестр» в 8.12-редакторе ЛК нет).
  await section(page, 'Шаблоны').click();
  await expect(page).toHaveURL(new RegExp(`${objectPath.replace(/[/#]/g, '\\$&')}/templates$`));
  await expect(page.locator('.cab-objects').getByRole('combobox')).toHaveValue('Объект 2');
  const family = page.getByRole('region', { name: 'Шаблон Квартира студия', exact: true });
  await expect(family).toContainText('Черновик');
  await family.getByRole('button', { name: 'Переименовать' }).click();
  await modal.getByRole('textbox').fill('Студия 27');
  await modal.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('region', { name: 'Шаблон Студия 27' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('cabinet-templates.png') });
  await actor(page, 'РП интегратора');
  await expect(page.getByRole('region', { name: 'Шаблон Студия 27' })).toBeVisible();
  await expect(button(page, 'Переименовать')).toHaveCount(0);
  await expect(button(page, '＋ Создать')).toHaveCount(0);
  await object(page, 'Объект 1');
  await section(page, 'Шаблоны').click();
  await expect(page.getByRole('region', { name: 'Шаблон Однокомнатная' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Шаблон Студия 27' })).toHaveCount(0);
});

test('mobile shell fits at 375px; manager can save their own resident contact', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await actor(page, 'Менеджер застройщика');
  await expect(section(page, 'Пользователи')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Меню профиля' }).click();
  await page.getByRole('option', { name: 'Мой профиль' }).click();
  await expect(page.getByRole('heading', { name: 'Контакты для жителей' })).toBeVisible();
  const email = page.locator('.uo-contact input[type="email"]');
  await email.fill('resident.contact@demo.invalid');
  await page
    .locator('.uo-contact')
    .getByRole('button', { name: /Сохранить/ })
    .click();
  await expect(page.getByRole('status').filter({ hasText: 'Контакты сохранены' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({ path: info.outputPath('cabinet-mobile.png') });
});

test('mobile templates: both roles use the full catalog without horizontal page scroll', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/#/objects/o1/templates');
  for (const role of ['Инженер', 'Администратор']) {
    if (role === 'Администратор') await actor(page, role);
    const family = page.getByRole('region', { name: 'Шаблон Однокомнатная', exact: true });
    await expect(family).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      375,
    );
    const scroller = family.locator('.table-scrollable-container');
    expect(
      await scroller.evaluate((el) => {
        el.scrollLeft = el.scrollWidth;
        return el.scrollLeft > 0;
      }),
    ).toBe(true);
    if (role === 'Инженер') {
      for (const control of [
        button(page, '＋ Создать'),
        family.getByRole('button', { name: 'Переименовать' }),
      ]) {
        const bounds = await control.boundingBox();
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(375);
      }
      await family.getByRole('button', { name: 'Переименовать' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await button(page, 'Закрыть').click();
    }
    await page.screenshot({
      path: info.outputPath(
        'templates-375-' + (role === 'Инженер' ? 'engineer' : 'admin') + '.png',
      ),
    });
  }
  await section(page, 'Об объекте').click();
  await expect(page.getByRole('heading', { name: 'Объект 1', exact: true })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Разделы объекта' });
  await expect
    .poll(() =>
      nav.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const active = el.querySelector('[aria-current="page"]')?.getBoundingClientRect();
        return active && active.left >= rect.left - 1 && active.right <= rect.right + 1;
      }),
    )
    .toBe(true);
});
