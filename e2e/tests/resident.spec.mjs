import { test, expect } from '@playwright/test';
import { pickSelect } from '../helpers/select.mjs';

// Приёмка UC-19/20/21 в главном приложении. Три демо-входа (вкладки одного браузера, общее
// хранилище ЛК): менеджер, второй менеджер и РП застройщика. Публичное окно жителя открывается
// из ЛК без сессии сотрудника.

const button = (page, name) => page.getByRole('button', { name, exact: true });
async function pick(page, selector, name) {
  await selector.getByRole('combobox').click();
  await page.getByRole('tree').getByText(name, { exact: true }).click();
}
const actor = (page, name) => pick(page, page.locator('.role'), name);
test('контакты застройщика сохраняет РП; четвёртая неизвестная ссылка показывает время блокировки', async ({
  page,
}) => {
  await page.goto('/');
  await actor(page, 'РП застройщика');
  await page.getByRole('link', { name: 'Об объекте', exact: true }).click();
  const contacts = page.getByRole('region', { name: 'Контакты организации для жителей' });
  const phone = '+' + '7' + '0'.repeat(10);
  await contacts.getByRole('textbox', { name: 'Телефон организации' }).fill(phone);
  await contacts.getByRole('button', { name: 'Сохранить контакты организации' }).click();
  await expect(page.getByText('Данные объекта сохранены', { exact: true })).toBeVisible();
  await page.reload();
  await expect(contacts.getByRole('textbox', { name: 'Телефон организации' })).toHaveValue(phone);
  for (let i = 0; i < 4; i++) {
    await page.goto('/#/resident/' + '0'.repeat(32) + i);
    await npState(page, i === 3 ? 'NP-52' : 'NP-01');
  }
  await expect(page.getByText(/Повторите через \d+ с\./)).toBeVisible();
  await page.reload();
  await npState(page, 'NP-52');
});
const row = (page, number) =>
  page.getByRole('row').filter({
    has: page.getByRole('checkbox', { name: `Выбрать квартиру ${number}`, exact: true }),
  });
const card = (page) => page.locator('.resident-card');
const npState = (page, state) => expect(card(page)).toHaveAttribute('data-state', state);
const search = (page) => page.getByRole('textbox', { name: 'Поиск квартир', exact: true });
const found = (page) => page.getByText(/^Найдено: \d+$/);
const dialog = (page) => page.locator('[aria-labelledby="resident-invite-title"]');
// Вкладки застройщика (apartmentTabs v8.12): имя — «<подпись> (<число>)».
const tab = (page, label) =>
  page.getByRole('tab', { name: new RegExp('^' + label + ' \\(\\d+\\)$') });

// Навигационные токены — секреты: не попадают ни в снимки, ни в trace, ни в тексты ошибок.
// Снимки маскируют поле ссылки, текст приглашения, карточку с QR, ссылку и QR получения;
// сравнения со значением токена сводятся к boolean до expect; ошибки шагов очищаются от
// длинных токеноподобных строк (например, URL в ошибке page.goto).
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
const SECRET_SHAPES = [
  'input[aria-label="Навигационная ссылка"]',
  'textarea[aria-label="Текст приглашения"]',
  '.invite-image',
  '.resident-qr',
  '.resident-url',
  '.resident-link-button',
].join(', ');
const shot = (page, path) => page.screenshot({ path, mask: [page.locator(SECRET_SHAPES)] });
const redact = (text) => String(text ?? '').replace(/[A-Za-z0-9_-]{24,}/g, '<redacted>');
const holds = (probe, message) =>
  expect.poll(async () => Boolean(await probe()), { message, timeout: 5_000 }).toBe(true);
const linkOf = (page) => page.getByLabel('Навигационная ссылка');

async function staffPage(context, name, errors) {
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(`${name}: ${error.message}`));
  await page.goto('/');
  await actor(page, name);
  await expect(page.getByRole('heading', { name: 'Квартиры', level: 1 })).toBeVisible();
  await expect(row(page, '302')).toBeVisible();
  return page;
}

test('resident: выдача → публичное окно → отзыв в открытом окне → перевыпуск, смена ответственного → получение дома', async ({
  browser,
}, info) => {
  test.setTimeout(90_000);
  try {
    await scenario(browser, info);
  } catch (error) {
    const clean = new Error(redact(error?.message));
    clean.stack = redact(error?.stack);
    throw clean;
  }
});

async function scenario(browser, info) {
  const context = await browser.newContext({
    permissions: ['clipboard-read', 'clipboard-write'],
    viewport: { width: 1440, height: 1000 },
    locale: 'ru-RU',
  });
  const errors = [];
  const manager = await staffPage(context, 'Менеджер застройщика', errors);

  // Менеджер берёт квартиру и формирует приглашение.
  await expect(row(manager, '302')).toContainText('Не сформировано');
  await expect(row(manager, '302')).toContainText('Не назначен');
  await expect(button(manager, 'Пригласить в квартиру 302')).toBeDisabled();
  await button(manager, 'Взять себе квартиру 302').click();
  await expect(
    manager.getByRole('status').filter({ hasText: 'Квартира закреплена за вами' }),
  ).toBeVisible();
  await expect(row(manager, '302')).toContainText('Менеджер Демо (это вы)');
  await shot(manager, info.outputPath('manager-taken.png'));
  await button(manager, 'Пригласить в квартиру 302').click();
  await button(manager, 'Сформировать').click();
  const linkInput = linkOf(manager);
  await expect(linkInput).not.toBeEditable();
  await holds(
    async () => /#\/resident\/[0-9a-f]{36}$/.test(await linkInput.inputValue()),
    'поле ссылки: #/resident/<token>',
  );
  const link = await linkInput.inputValue();
  await button(manager, 'Скопировать текст').click();
  await holds(
    async () => (await manager.evaluate(() => navigator.clipboard.readText())).includes(link),
    'буфер обмена содержит ссылку',
  );
  await shot(manager, info.outputPath('manager-invite.png'));

  // Публичное окно без сессии сотрудника.
  const [resident] = await Promise.all([
    context.waitForEvent('page'),
    button(manager, 'Посмотреть страницу жителя').click(),
  ]);
  resident.on('pageerror', (error) => errors.push(`resident: ${error.message}`));
  await npState(resident, 'NP-30');
  expect(await resident.evaluate(() => window.opener)).toBeNull();
  await expect(resident.locator('.cab-header')).toHaveCount(0);
  await expect(card(resident)).toContainText('Квартира 302');
  await expect(card(resident)).toContainText('Демо-город, ул. Примерная, 1');
  await expect(card(resident)).toContainText('+7 900 000-00-01');
  await button(resident, 'Да, это моя квартира').click();
  await npState(resident, 'NP-31');
  const receiptUrl = await resident.locator('.resident-link-button').getAttribute('href');
  expect(
    /#\/receive\/[0-9a-f]{36}$/.test(receiptUrl ?? ''),
    'ссылка получения: #/receive/<token>',
  ).toBe(true);

  // Второй менеджер видит статус и ответственного, но не ссылку и не отзыв.
  const manager2 = await staffPage(context, 'Менеджер Демо 2 · Менеджер застройщика', errors);
  await expect(row(manager2, '302')).toContainText('Сформировано');
  await expect(row(manager2, '302')).toContainText('Менеджер Демо');
  await button(manager2, 'Приглашение квартиры 302').click();
  await expect(dialog(manager2)).toContainText(
    'Приглашениями квартиры управляет ответственный менеджер: Менеджер Демо',
  );
  await expect(manager2.getByLabel('Навигационная ссылка')).toHaveCount(0);
  await expect(button(manager2, 'Отозвать')).toHaveCount(0);
  await button(manager2, 'Закрыть').click();

  // Отзыв менеджером: открытое окно жителя само переходит в NP-11, повторное открытие — тоже.
  await button(manager, 'Отозвать').click();
  await dialog(manager)
    .locator('.invite-modal-footer')
    .getByRole('button', { name: 'Отозвать' })
    .click();
  await expect(dialog(manager).locator('[data-status="revoked"]')).toBeVisible();
  await npState(resident, 'NP-11');
  await resident.reload();
  await npState(resident, 'NP-11');
  const receive = await context.newPage();
  receive.on('pageerror', (error) => errors.push(`receive: ${error.message}`));
  await receive.goto('/' + receiptUrl);
  await npState(receive, 'NP-11');
  await expect(receive.getByRole('button', { name: /Авторизоваться/ })).toHaveCount(0);

  // Перевыпуск: новая ссылка, прежняя остаётся отозванной.
  await button(manager, 'Перевыпустить').click();
  await dialog(manager)
    .locator('.invite-modal-footer')
    .getByRole('button', { name: 'Перевыпустить' })
    .click();
  await expect(dialog(manager).locator('[data-status="active"]')).toBeVisible();
  const link2 = await linkOf(manager).inputValue();
  expect(link2 !== link, 'перевыпуск выдал новую ссылку').toBe(true);
  await button(manager, 'Закрыть').click();

  // Поиск: по статусу приглашения и ответственному — да, по секретной ссылке — нет.
  await search(manager).fill(link2.split('/').pop());
  await expect(found(manager)).toHaveText('Найдено: 0');
  await search(manager).fill('менеджер демо');
  await expect(found(manager)).toHaveText('Найдено: 1');
  await expect(row(manager, '302')).toBeVisible();
  await search(manager).fill('');
  await manager.getByRole('combobox', { name: 'Статус приглашения' }).click();
  await manager.getByRole('tree').getByText('Сформировано', { exact: true }).click();
  await expect(found(manager)).toHaveText('Найдено: 1');
  await button(manager, 'Сбросить фильтры').click();
  await expect(manager.getByRole('combobox', { name: 'Статус приглашения' })).toHaveValue(
    'Все статусы приглашения',
  );
  // Сброс фильтров не меняет вкладку (clearFilters v8.12). Вкладка по умолчанию у застройщика —
  // «В работе»: отгруженные, ещё не у жителя (302, 303, 501). 401 у жителя видна только во «Все».
  await expect(tab(manager, 'В работе')).toHaveAttribute('aria-selected', 'true');
  await expect(tab(manager, 'В работе')).toHaveAccessibleName('В работе (3)');
  await expect(found(manager)).toHaveText('Найдено: 3');
  await tab(manager, 'Все').click();
  await expect(found(manager)).toHaveText('Найдено: 4');
  await tab(manager, 'В работе').click();
  await expect(found(manager)).toHaveText('Найдено: 3');

  // Полоса ответственного в карточке: у свободной квартиры — «Взять себе».
  await row(manager, '501').getByRole('button', { name: 'Открыть', exact: true }).click();
  const strip501 = manager.getByRole('group', { name: 'Ответственный менеджер' });
  await expect(strip501).toContainText('Ответственный менеджер: Не назначен');
  await expect(strip501.getByRole('button', { name: 'Взять себе' })).toBeVisible();
  await expect(strip501.getByRole('button', { name: /ответственного/ })).toHaveCount(0);
  await shot(manager, info.outputPath('manager-strip.png'));
  await button(manager, 'Вернуться в реестр').click();

  // Окна, открытые до передачи: карточка приглашения у менеджера и страница жителя.
  await button(manager, 'Приглашение квартиры 302').click();
  await holds(
    async () => (await linkOf(manager).inputValue()) === link2,
    'ссылка менеджера = link2',
  );
  await resident.goto('/' + link2.slice(link2.indexOf('#')));
  await npState(resident, 'NP-30');
  await expect(card(resident)).toContainText('+7 900 000-00-01');

  // РП застройщика передаёт квартиру второму менеджеру.
  const dev = await staffPage(context, 'РП застройщика', errors);
  const pick302 = dev.getByRole('checkbox', { name: 'Выбрать квартиру 302', exact: true });
  // SDDS Checkbox: клик по подписи-триггеру (как в assembly-start.spec).
  await row(dev, '302')
    .locator('label')
    .filter({ has: dev.locator('.checkbox-trigger') })
    .click();
  await expect(pick302).toBeChecked();
  await button(dev, 'Назначить ответственного').click();
  const assign = dev.locator('[aria-labelledby="resident-assign-title"]');
  await expect(assign).toContainText(
    'Выбрано квартир: 1 (у 1 уже есть ответственный — он будет заменён).',
  );
  await pickSelect(assign, 'Ответственный менеджер', 'Менеджер Демо 2 — нет контактов для жителей');
  await shot(dev, info.outputPath('dev-assign.png'));
  await assign.getByRole('button', { name: 'Назначить', exact: true }).click();
  await expect(
    dev.getByRole('status').filter({ hasText: 'Готово: изменено квартир — 1' }),
  ).toBeVisible();
  await expect(row(dev, '302')).toContainText('Менеджер Демо 2');
  await expect(row(dev, '302')).toContainText('нет контактов');
  // Уже открытые окна обновились без перезагрузки.
  await expect(manager.getByLabel('Навигационная ссылка')).toHaveCount(0);
  await expect(dialog(manager)).toContainText(
    'Приглашениями квартиры управляет ответственный менеджер: Менеджер Демо 2',
  );
  await expect(button(manager, 'Отозвать')).toHaveCount(0);
  await npState(resident, 'NP-30');
  await expect(card(resident)).not.toContainText('+7 900 000-00-01');
  await button(manager, 'Закрыть').click();
  // Второй менеджер ищется по имени и в реестре РП.
  await search(dev).fill('Менеджер Демо 2');
  await expect(found(dev)).toHaveText('Найдено: 1');
  await search(dev).fill('');
  await row(dev, '302').getByRole('button', { name: 'Открыть', exact: true }).click();
  const strip = dev.getByRole('group', { name: 'Ответственный менеджер' });
  await expect(strip).toContainText('Ответственный менеджер: Менеджер Демо 2');
  await expect(strip).toContainText('нет контактов');
  await expect(strip.getByRole('button', { name: 'Взять себе' })).toHaveCount(0);
  await strip.getByRole('button', { name: 'Сменить ответственного' }).click();
  await expect(assign).toContainText(
    'Выбрано квартир: 1 (у 1 уже есть ответственный — он будет заменён).',
  );
  await shot(dev, info.outputPath('dev-strip-assign.png'));
  await assign.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(assign).toHaveCount(0);
  await button(dev, 'Вернуться в реестр').click();

  // Прежний менеджер больше не управляет приглашением.
  await expect(row(manager, '302')).toContainText('Менеджер Демо 2');
  await button(manager, 'Приглашение квартиры 302').click();
  await expect(manager.getByLabel('Навигационная ссылка')).toHaveCount(0);
  await button(manager, 'Закрыть').click();

  // Новый ответственный получает ту же действующую ссылку; житель получает дом.
  await expect(row(manager2, '302')).toContainText('Менеджер Демо 2 (это вы)');
  await button(manager2, 'Приглашение квартиры 302').click();
  await holds(
    async () => (await linkOf(manager2).inputValue()) === link2,
    'ссылка менеджера 2 = link2',
  );
  await resident.goto('/' + link2.slice(link2.indexOf('#')));
  await npState(resident, 'NP-30');
  // У нового ответственного нет контактов для жителя.
  await expect(card(resident)).not.toContainText('+7 900 000-00-01');
  await button(resident, 'Да, это моя квартира').click();
  await npState(resident, 'NP-31');
  const receipt2 = await resident.locator('.resident-link-button').getAttribute('href');
  await receive.goto('/' + receipt2);
  await expect(button(receive, 'Авторизоваться в PWA (эмуляция)')).toBeVisible();

  // UC-18: открытый сервис блокирует выдачу и получение по уже открытым ссылкам.
  await row(dev, '302').getByRole('button', { name: 'Открыть', exact: true }).click();
  const devCard = dev
    .getByRole('region', { name: 'Квартира 302' })
    .filter({ has: dev.getByRole('heading', { name: 'Квартира 302' }) });
  await button(devCard, 'Передать в сервис').click();
  const serviceForm = dev.getByRole('dialog', {
    name: 'Передать в сервис · квартира 302',
    exact: true,
  });
  await serviceForm
    .getByRole('textbox', { name: 'Что нужно сделать (обязательно)', exact: true })
    .fill('Не работает выключатель в коридоре');
  await pickSelect(serviceForm, 'Место выполнения работ (обязательно)', 'Квартира');
  await button(serviceForm, 'Передать в сервис').click();
  const banner = devCard.getByRole('status', { name: 'Сервис' });
  await expect(banner).toContainText('Создана');
  await npState(resident, 'NP-20');
  await npState(receive, 'NP-20');
  await expect(receive.getByRole('button', { name: /Авторизоваться|Получить дом/ })).toHaveCount(0);
  await expect(dialog(manager2).locator('[data-status="suspended_service"]')).toBeVisible();
  await expect(dialog(manager2)).toContainText('Приостановлено · сервис');
  await expect(dialog(manager2)).toContainText('Сначала закройте или отзовите сервисное обращение');
  await expect(button(manager2, 'Перевыпустить')).toHaveCount(0);
  await shot(manager2, info.outputPath('manager2-service.png'));
  await shot(resident, info.outputPath('resident-service.png'));

  // Сервис отозван: доступ по тем же ссылкам вернулся без перевыпуска.
  await button(banner, 'Отозвать заявку').click();
  await button(dev.getByRole('dialog', { name: /^Отозвать заявку SRV-/ }), 'Отозвать').click();
  await expect(devCard.getByRole('status', { name: 'Сервис' })).toHaveCount(0);
  await button(dev, 'Вернуться в реестр').click();
  await npState(resident, 'NP-31');
  await expect(dialog(manager2).locator('[data-status="active"]')).toBeVisible();
  await holds(
    async () => (await linkOf(manager2).inputValue()) === link2,
    'ссылка менеджера 2 = link2',
  );
  await expect(receive.locator('.resident-card')).not.toHaveAttribute('data-state', 'NP-20');
  await button(receive, 'Авторизоваться в PWA (эмуляция)').click();
  await button(receive, 'Получить дом (эмуляция)').click();
  await npState(receive, 'NP-40');
  await npState(resident, 'NP-40');
  await expect(dialog(manager2).locator('[data-status="accepted"]')).toBeVisible();
  await button(manager2, 'Закрыть').click();
  // Принятая квартира уходит из «В работе» (там остаются 303 и 501) и видна во «Все» — без ручного
  // «Обновить данные»: после UC-20 перечитываются обе проекции (реестр и приглашения).
  await expect(tab(manager2, 'В работе')).toHaveAccessibleName('В работе (2)');
  await expect(tab(manager2, 'У жителя')).toHaveAccessibleName('У жителя (2)');
  // Соседнее окно прежнего менеджера (диалог закрыт) обновилось само по событию из окна жителя.
  await expect(tab(manager, 'В работе')).toHaveAccessibleName('В работе (2)');
  await expect(tab(manager, 'У жителя')).toHaveAccessibleName('У жителя (2)');
  await expect(row(manager2, '302')).toHaveCount(0);
  await tab(manager2, 'Все').click();
  await expect(row(manager2, '302')).toContainText('Принято жителем');
  await shot(manager2, info.outputPath('manager2-accepted.png'));

  // Из полученной квартиры открывается замороженный архив без рабочих команд.
  await tab(manager2, 'У жителя').click();
  // Архивная строка выбирается, но не допускает рабочих команд.
  await manager2
    .getByRole('row')
    .filter({ hasText: 'Этаж 3, секция 1' })
    .getByRole('button', { name: /Сведения|Открыть/ })
    .click();
  const archive = manager2.getByRole('region', { name: 'Карточка наладки' });
  await expect(archive.getByRole('heading', { name: 'Архив передачи' })).toBeVisible();
  await expect(archive).toContainText('Ответственный при передаче: Менеджер Демо 2');
  await expect(manager2.getByRole('group', { name: 'Ответственный менеджер' })).toHaveCount(0);
  for (const name of [
    'Взять себе',
    'Сменить ответственного',
    'Назначить ответственного',
    'Пригласить',
    'Отозвать',
    'Перевыпустить',
    'Перевести в доработку',
    'Передать в сервис',
  ]) {
    await expect(
      manager2
        .getByRole('region', { name: /^Квартира / })
        .getByRole('button', { name, exact: true }),
    ).toHaveCount(0);
  }
  await shot(manager2, info.outputPath('manager2-archive.png'));
  await button(manager2, 'Вернуться в реестр').click();

  // Одно хранилище ЛК; токены не попадают в строки реестра.
  const stored = await manager.evaluate(() => ({
    keys: Object.keys(localStorage).sort(),
    limiter: JSON.parse(localStorage.getItem('smarthome-resident-attempts-v1') || 'null'),
    rows: JSON.parse(localStorage.getItem('smarthome-sdds-registry-v1')).rows,
  }));
  expect(stored.keys).toEqual(['smarthome-resident-attempts-v1', 'smarthome-sdds-registry-v1']);
  expect(Object.keys(stored.limiter).sort()).toEqual(['misses', 'until']);
  expect(stored.limiter.misses.every(Number.isFinite)).toBe(true);
  expect(Number.isFinite(stored.limiter.until)).toBe(true);
  expect(
    JSON.stringify(stored.rows).includes(link2.split('/').pop()),
    'токен не хранится в строках реестра',
  ).toBe(false);
  expect(errors).toEqual([]);
  await context.close();
}
