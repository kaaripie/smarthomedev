import { test, expect } from '@playwright/test';

// UC-06 (v8.12): штатная первичная привязка Hn на новой квартире без учебного комплекта.
// Маршрут из основного приложения: Инженер создаёт квартиру и назначает опубликованный шаблон,
// РП назначает «Наладчик 2», наладчик начинает сборку и привязывает Hn через API ЛК.
// Действия УД/мобильного Салют в демо явно эмулируются кнопками прототипа.
const KEY = 'smarthome-sdds-registry-v1';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function actor(page, label) {
  const pick = page.locator('.role').getByRole('combobox');
  if ((await pick.inputValue()) !== label) {
    await pick.click();
    await page.getByRole('tree').getByText(label, { exact: true }).click();
  }
  await expect(pick).toHaveValue(label);
  await expect(button(page, 'Обновить данные')).toBeEnabled();
}
const row = (page, number) =>
  page
    .getByRole('region', { name: 'Реестр квартир', exact: true })
    .getByRole('row')
    .filter({ has: page.getByText(number, { exact: true }) });
async function find(page, number) {
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(number);
  await expect(row(page, number)).toHaveCount(1);
}
async function assign(page, number, kind, option) {
  await find(page, number);
  const box = row(page, number).getByRole('checkbox', { name: `Выбрать квартиру ${number}` });
  if (!(await box.isChecked())) {
    await box.focus();
    await box.press('Space');
  }
  await expect(box).toBeChecked();
  await button(page, `Назначить ${kind}`).click();
  const preview = page.getByRole('region', { name: 'Подтверждение назначения', exact: true });
  await preview.getByRole('combobox').click();
  await page.getByRole('tree').getByText(option, { exact: true }).click();
  await button(preview, 'Подтвердить назначение').click();
  await expect(preview).toHaveCount(0);
}
async function tick(scope, name) {
  const box = scope.getByRole('checkbox', { name, exact: true });
  if (!(await box.isChecked())) await scope.locator('label').filter({ hasText: name }).click();
  await expect(box).toBeChecked();
}

async function startNewApartment(page, number, template) {
  await page.goto('/');
  await actor(page, 'Инженер');
  await button(page, 'Добавить квартиру').click();
  const add = page.getByRole('dialog', { name: 'Добавить квартиру' });
  await add.getByRole('textbox', { name: 'Квартира', exact: true }).fill(number);
  await add.getByRole('spinbutton', { name: 'Этаж', exact: true }).fill('7');
  await button(add, 'Добавить квартиру').click();
  await expect(add).toHaveCount(0);
  await assign(page, number, 'шаблон', template);
  await actor(page, 'РП интегратора');
  await assign(page, number, 'наладчика', 'Наладчик 2');
  await actor(page, 'Наладчик 2 · Наладчик');
  await find(page, number);
  await button(row(page, number), 'Открыть').click();
  const drawer = page.getByRole('region', { name: `Квартира ${number}`, exact: true });
  const prep = drawer.getByRole('region', { name: 'Подготовка к сборке', exact: true });
  for (const name of await prep
    .getByRole('checkbox')
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-label'))))
    await tick(prep, name);
  await button(prep, 'Начать работу').click();
  await button(prep, 'Подтвердить начало сборки').click();
  await expect(page.getByRole('status').filter({ hasText: 'Сборка начата.' })).toBeVisible();
  await expect(
    drawer.getByRole('tab', { name: 'Головные устройства', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  return drawer;
}
const stored = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY);

test('speaker: create → template → technician → start → three-step Hn binding → stage closes', async ({
  page,
}, info) => {
  const drawer = await startNewApartment(page, 'UC6-01', 'Однокомнатная · v2');
  const head = drawer.getByRole('region', { name: 'Головная позиция H1', exact: true });
  const search = head.getByRole('region', { name: 'Поиск устройства H1', exact: true });
  await expect(drawer).not.toContainText('Нет поддерживаемого плана обязательных проверок Hn');
  await expect(head.locator('.device-card-head')).toContainText('Не назначен');
  await expect(search).toContainText('Сверка с корпусом · Откроется после привязки');
  await expect(head.getByRole('checkbox', { name: 'Совпадают', exact: true })).toBeDisabled();
  const serial = search.getByRole('textbox', { name: 'Серийный номер колонки' });
  await expect(serial).toBeDisabled();
  await expect(search).toContainText('Станет доступно после подтверждения серийного номера.');
  await button(search.locator('[data-speaker-stage="1"]'), 'Готово').click();
  await expect(search.locator('[data-speaker-stage="1"]')).toContainText('Готово');
  await expect(serial).toBeEnabled();
  const done = search.locator('[data-speaker-stage="2"]').getByRole('button', { name: 'Готово' });
  await expect(done).toBeDisabled();
  await serial.fill('SN-WRONG');
  await done.click();
  await expect(serial).toBeDisabled();
  await expect(search).toContainText('Ожидаем появления колонки…');
  // «Не то устройство» на шаге 2: поле снова доступно, ожидание остановлено.
  await button(search, 'Не то устройство').click();
  await expect(serial).toBeEnabled();
  await expect(serial).toHaveValue('SN-WRONG');
  await serial.fill('SN-BOX-0601');
  await search.locator('[data-speaker-stage="2"]').getByRole('button', { name: 'Готово' }).click();
  await expect(search).toContainText('Произнесите фразу «Салют, волшебная фраза» в колонку');
  await expect(search).toContainText('Серийный номер: SN-BOX-0601');
  await page.screenshot({ path: info.outputPath('speaker-waiting.png'), fullPage: false });
  let state = await stored(page);
  let apt = state.rows.find((r) => r.number === 'UC6-01');
  expect(apt.bound?.H1).toBeUndefined();
  await button(search, 'эмулировать успешную привязку').click();
  await expect(head.locator('.device-card-head')).toContainText('Назначен');
  await expect(search).toContainText('S/N: SN-BOX-0601');
  await expect(head).toContainText('Колонка SberBoom Home · S/N: SN-BOX-0601');
  state = await stored(page);
  apt = state.rows.find((r) => r.number === 'UC6-01');
  expect(apt.headBindings.H1).toMatchObject({
    status: 'confirmed',
    sn: 'SN-BOX-0601',
    model: 'speaker',
  });
  expect(apt.bound.H1).toBe(apt.headBindings.H1.deviceId);
  expect(apt.assemblyStart.headPlan.source).toBe('v8.12-system-minimum');
  expect(apt.snapshot.headCheckPlan).toBeUndefined();
  await page.screenshot({ path: info.outputPath('speaker-bound.png'), fullPage: false });
  // Сверка и маркировка — существующими командами; этап закрывается без скрытого плана.
  await head.getByRole('checkbox', { name: 'Совпадают', exact: true }).press('Space');
  await button(
    drawer.getByRole('region', { name: 'Подтверждение рабочего действия' }),
    'Подтвердить действие',
  ).click();
  await expect(head).toContainText('Сверка сохранена. Маркировка ещё не подтверждена.');
  const marking = head.getByRole('region', { name: 'Маркировка H1', exact: true });
  await tick(marking, 'Напечатаны');
  await tick(marking, 'Наклеена на устройство');
  expect(
    (await stored(page)).rows.find((r) => r.number === 'UC6-01').headMarkings?.H1,
  ).toBeUndefined();
  await expect(button(marking, 'Подтвердить маркировку')).toHaveCount(0);
  await marking.getByRole('checkbox', { name: 'Наклеена на слот', exact: true }).press('Space');
  await expect(drawer.getByRole('tab', { name: 'Устройства', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  state = await stored(page);
  apt = state.rows.find((r) => r.number === 'UC6-01');
  expect(apt.phase).toBe('devices');
  await page.reload();
  await expect(page.getByRole('region', { name: /^Квартира / })).toBeVisible();
  expect((await stored(page)).rows.find((r) => r.number === 'UC6-01').bound.H1).toBe(apt.bound.H1);
});

test('hub: service home card «Использовать», then «Не то устройство» returns it', async ({
  page,
}, info) => {
  const drawer = await startNewApartment(page, 'UC6-02', 'Двухкомнатная · v1');
  // Дерево мастера добавляет к имени кнопки статус экземпляра («Экземпляр не назначен»).
  await drawer.getByRole('button', { name: /^H2 · Умный хаб Sber/ }).click();
  const head = drawer.getByRole('region', { name: 'Головная позиция H2', exact: true });
  const search = head.getByRole('region', { name: 'Поиск устройства H2', exact: true });
  await expect(search).toContainText('Рабочий аккаунт Салют');
  await expect(search).toContainText('Сервисный дом · Наладчик 2 (стенд 2)');
  await expect(search).toContainText(
    'Найдено хабов: 3. Выберите один и сверьте его S/N с корпусом.',
  );
  await expect(search).not.toContainText('Тест прототипа');
  await expect(search).toContainText('Сверка с корпусом · Откроется после выбора хаба');
  await page.screenshot({ path: info.outputPath('hub-cards.png'), fullPage: false });
  const card = search
    .getByRole('status', { name: 'Найдено: Умный хаб Sber' })
    .filter({ hasText: 'SN-STHUB-202' });
  await button(card, 'Использовать').click();
  await expect(head.locator('.device-card-head')).toContainText('Назначен');
  await expect(search).toContainText('Device ID: HUB-STAND-202');
  await expect(head).toContainText('S/N: SN-STHUB-202');
  await button(search, 'Не то устройство').click();
  const modal = page.getByRole('dialog', { name: 'Не то устройство' });
  await expect(modal).toContainText('Хаб будет отвязан от B2B и возвращён в сервисный дом Салют.');
  await button(modal, 'Вернуть и начать заново').click();
  await expect(modal).toHaveCount(0);
  await expect(head.locator('.device-card-head')).toContainText('Не назначен');
  await expect(search).toContainText('Найдено хабов: 3.');
  const apt = (await stored(page)).rows.find((r) => r.number === 'UC6-02');
  expect(apt.bound?.H2).toBeUndefined();
  expect(apt.headBindingHistory.map((i) => i.result)).toContain(
    'Хаб возвращён из B2B в сервисный дом',
  );
  // Демо-кнопка прототипа: эмулируемое появление нового хаба в сервисном доме (событие УД).
  await button(search, 'Эмулировать привязку').click();
  await expect(search).toContainText('Найдено хабов: 4.');
  await button(card, 'Использовать').click();
  await button(search, 'Сломалось').click();
  const broken = page.getByRole('dialog', { name: 'Сломалось' });
  await expect(broken).toContainText('будет списано');
  await button(broken, 'Закрыть').click();
  await expect(search).toContainText('Device ID: HUB-STAND-202');
  await button(search, 'Сломалось').click();
  await button(broken, 'Списать экземпляр').click();
  await expect(broken).toHaveCount(0);
  await expect(search).toContainText('Найдено хабов: 3.');
  await expect(card).toHaveCount(0);
  expect((await stored(page)).retiredDevices.map((d) => d.deviceId)).toContain('HUB-STAND-202');
});

test('RP+tech: one combined login assigns itself and binds H1 via the technician grant', async ({
  page,
}) => {
  const number = 'UC6-03';
  await page.goto('/');
  await actor(page, 'Инженер');
  await button(page, 'Добавить квартиру').click();
  const add = page.getByRole('dialog', { name: 'Добавить квартиру' });
  await add.getByRole('textbox', { name: 'Квартира', exact: true }).fill(number);
  await add.getByRole('spinbutton', { name: 'Этаж', exact: true }).fill('7');
  await button(add, 'Добавить квартиру').click();
  await expect(add).toHaveCount(0);
  await assign(page, number, 'шаблон', 'Однокомнатная · v2');
  const pick = page.locator('.role').getByRole('combobox');
  await pick.click();
  await page
    .getByRole('tree')
    .getByText(/РП и наладчик Демо/)
    .click();
  await expect(button(page, 'Обновить данные')).toBeEnabled();
  await find(page, number);
  const box = row(page, number).getByRole('checkbox', { name: `Выбрать квартиру ${number}` });
  await box.focus();
  await box.press('Space');
  await button(page, 'Назначить наладчика').click();
  const preview = page.getByRole('region', { name: 'Подтверждение назначения', exact: true });
  await preview.getByRole('combobox').click();
  await page
    .getByRole('tree')
    .getByText(/РП и наладчик Демо/)
    .click();
  await button(preview, 'Подтвердить назначение').click();
  await expect(preview).toHaveCount(0);
  await button(row(page, number), 'Открыть').click();
  const drawer = page.getByRole('region', { name: `Квартира ${number}`, exact: true });
  const prep = drawer.getByRole('region', { name: 'Подготовка к сборке', exact: true });
  for (const name of await prep
    .getByRole('checkbox')
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-label'))))
    await tick(prep, name);
  await button(prep, 'Начать работу').click();
  await button(prep, 'Подтвердить начало сборки').click();
  await expect(page.getByRole('status').filter({ hasText: 'Сборка начата.' })).toBeVisible();
  const search = drawer.getByRole('region', { name: 'Поиск устройства H1', exact: true });
  await button(search.locator('[data-speaker-stage="1"]'), 'Готово').click();
  await search.getByRole('textbox', { name: 'Серийный номер колонки' }).fill('SN-RP2-0603');
  await search.locator('[data-speaker-stage="2"]').getByRole('button', { name: 'Готово' }).click();
  await button(search, 'эмулировать успешную привязку').click();
  await expect(search).toContainText('S/N: SN-RP2-0603');
  await expect(drawer.getByRole('alert')).toHaveCount(0);
  const apt = (await stored(page)).rows.find((r) => r.number === number);
  expect(apt.worker).toBe('rp2');
  expect(apt.headBindings.H1).toMatchObject({ status: 'confirmed', by: 'rp2' });
});
