import { test, expect } from '@playwright/test';
import { settledDrawer } from '../helpers/drawer.mjs';
import { selectDemoActor } from '../helpers/demo-actor.mjs';
import { pickSelect } from '../helpers/select.mjs';

// «Заменить устройство» в любом контексте работ: сборка (402), возвращённая в работу сборка (502, Р-130), сервис (303, Р-131).
// Подтверждение – общий CabinetModal с ConfirmButton(danger); недоступная замена – неактивная
// кнопка с подсказкой «Заменить устройство нельзя: <причина>. Снимает: <кто>».
const KEY = 'smarthome-sdds-registry-v1';
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const stored = (page, id) =>
  page.evaluate(
    ({ key, id }) => JSON.parse(localStorage.getItem(key)).rows.find((r) => r.id === id),
    { key: KEY, id },
  );
const shots = process.env.REPLACE_SHOTS_DIR;
const shot = async (page, name) => {
  await page.screenshot({ path: `test-results/${name}` });
  if (shots) await page.screenshot({ path: `${shots}/${name}` });
};

async function openApartment(page, actorId, number) {
  await page.goto('/');
  await expect(button(page, 'Обновить данные')).toBeEnabled();
  await selectDemoActor(page, actorId);
  const all = page.getByRole('tab', { name: /^Все \(/ });
  if (await all.count()) await all.click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(number);
  await button(page, 'Открыть').click();
  const dialog = await settledDrawer(page);
  await expect(
    dialog.getByRole('heading', { name: 'Квартира ' + number, exact: true }),
  ).toBeVisible();
  return dialog;
}

async function resume(page, dialog) {
  await button(dialog, 'Продолжить работу').click();
  await button(dialog, 'Подтвердить действие').click();
  await expect(page.getByRole('status').filter({ hasText: 'Работа продолжена.' })).toBeVisible();
}

const tree = (dialog) => dialog.getByRole('complementary', { name: 'Комнаты и устройства' });
const choose = (dialog, code) =>
  tree(dialog)
    .getByRole('button', { name: new RegExp('^' + code + ' · ') })
    .first()
    .click();
const stage = (dialog, title) =>
  dialog
    .getByRole('tab', { name: new RegExp(title) })
    .first()
    .click();

test('сборка 402: на паузе замена неактивна, подсказка – структурная причина', async ({ page }) => {
  const dialog = await openApartment(page, 'w2', '402');
  await choose(dialog, 'S1');
  const replace = button(dialog, 'Заменить устройство');
  await expect(replace).toBeDisabled();
  const target = dialog.locator('.replace-device-target');
  await expect(target).toHaveAttribute('data-replace-blocker', 'WORK_PAUSED');
  await target.hover();
  await expect(page.getByText('Заменить устройство нельзя: работа приостановлена.')).toBeVisible();
  await expect(target).toHaveAttribute(
    'aria-label',
    'Заменить устройство нельзя: работа приостановлена. Снимает: назначенный наладчик кнопкой «Продолжить работу».',
  );
});

test('сборка 402: чужая квартира – карточка только для чтения, замены нет', async ({ page }) => {
  const dialog = await openApartment(page, 'rp', '402');
  await stage(dialog, '^\\d?\\s*Устройства');
  await choose(dialog, 'S1');
  // Р-05: чужая квартира – карточка только для чтения, кнопок действий нет.
  await expect(button(dialog, 'Заменить устройство')).toHaveCount(0);
  await expect(dialog.locator('.replace-device-target')).toHaveCount(0);
});

test('сборка 402: замена исполнительного – подтверждение в модалке, позиция к поиску, итог сброшен', async ({
  page,
}) => {
  const dialog = await openApartment(page, 'w2', '402');
  await resume(page, dialog);
  await choose(dialog, 'S2');
  await button(dialog, 'Заменить устройство').click();
  const confirm = page.getByRole('dialog', { name: 'Заменить устройство S2?', exact: true });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('Привязка, проверка и маркировка позиции сбросятся.');
  await expect(confirm).toContainText('«Проверка комплекта» и «Упаковка»');
  await expect(confirm.getByRole('alert', { name: 'Зависимые устройства' })).toHaveCount(0);
  const danger = button(confirm, 'Отключить устройство');
  await expect(danger).toHaveClass(/cab-danger-button/);
  await shot(page, 'replace-device-confirm.png');
  await danger.click();
  await expect(confirm).toHaveCount(0);
  const card = dialog.getByRole('region', { name: 'Позиция S2', exact: true });
  await expect(card).toContainText('Не назначен');
  await expect(button(card, 'Запустить поиск')).toBeEnabled();
  const row = await stored(page, 'a8');
  expect(row.bound.S2).toBeUndefined();
  expect(row.deviceBindings.S2).toBeUndefined();
  expect(Object.keys(row.deviceChecks).some((k) => k.split('~')[0] === 'S2')).toBe(false);
  expect(row.deviceChecks.Ws1).toBeDefined();
  expect(row.phase).toBe('devices');
  expect(row.finalChecks).toBeUndefined();
  expect(row.packing).toBeUndefined();
});

// Р-132: головное не заменяется, пока привязаны подчинённые; автопереноса и каскада нет.
test('сборка 402: головное с подчинёнными – «Заменить устройство» недоступно; после отвязки работает', async ({
  page,
}) => {
  const dialog = await openApartment(page, 'w2', '402');
  await resume(page, dialog);
  const before = await stored(page, 'a8');
  const dependents = before.snapshot.positions
    .filter((p) => p.parent === 'H2' && before.bound[p.code])
    .map((p) => p.code);
  expect(dependents.length).toBeGreaterThan(1);
  await choose(dialog, 'H2');
  const head = dialog.getByRole('region', { name: 'Головная позиция H2', exact: true });
  await expect(button(head, 'Заменить устройство')).toBeDisabled();
  const reason = head.locator('[data-replace-blocker="HEAD_HAS_DEPENDENTS"]');
  await expect(reason).toHaveAttribute('aria-label', /сначала отвяжите подчинённые устройства/i);
  await reason.hover();
  await expect(page.getByText(/сначала отвяжите подчинённые устройства/i).first()).toBeVisible();
  await shot(page, 'replace-head-blocked.png');
  expect(await stored(page, 'a8')).toEqual(before);

  // Подчинённые отвязываются по одному через их «Заменить устройство».
  await stage(dialog, 'Устройства');
  for (const code of dependents) {
    await choose(dialog, code);
    await button(dialog, 'Заменить устройство').click();
    const one = page.getByRole('dialog', { name: `Заменить устройство ${code}?`, exact: true });
    await button(one, 'Отключить устройство').click();
    await expect(one).toHaveCount(0);
  }
  await stage(dialog, 'Головные устройства');
  await choose(dialog, 'H2');
  await expect(head.locator('[data-replace-blocker]')).toHaveCount(0);
  await button(head, 'Заменить устройство').click();
  const confirm = page.getByRole('dialog', { name: 'Заменить устройство H2?', exact: true });
  await expect(confirm.getByRole('alert', { name: 'Зависимые устройства' })).toHaveCount(0);
  await expect(button(confirm, 'Вернуть и начать заново')).toHaveClass(/cab-danger-button/);
  await button(confirm, 'Вернуть и начать заново').click();
  await expect(confirm).toHaveCount(0);
  const row = await stored(page, 'a8');
  expect(row.bound.H2).toBeUndefined();
  expect(row.bound.H1).toBeDefined();
  expect(row.bound.S1).toBeDefined();
  expect(row.phase).toBe('heads');
  await expect(
    dialog.getByRole('tab', { name: /Головные устройства/, selected: true }),
  ).toBeVisible();
});

test('сборка 402: головное без подчинённых – обычное подтверждение', async ({ page }) => {
  const dialog = await openApartment(page, 'w2', '402');
  await resume(page, dialog);
  // H1 держит только S1: после замены S1 у H1 не остаётся привязанных исполнительных.
  await choose(dialog, 'S1');
  await button(dialog, 'Заменить устройство').click();
  const first = page.getByRole('dialog', { name: 'Заменить устройство S1?', exact: true });
  await button(first, 'Отключить устройство').click();
  await expect(first).toHaveCount(0);
  const before = await stored(page, 'a8');
  expect(before.snapshot.positions.some((p) => p.parent === 'H1' && before.bound[p.code])).toBe(
    false,
  );
  await stage(dialog, 'Головные устройства');
  await choose(dialog, 'H1');
  await button(
    dialog.getByRole('region', { name: 'Головная позиция H1', exact: true }),
    'Заменить устройство',
  ).click();
  const confirm = page.getByRole('dialog', { name: 'Заменить устройство H1?', exact: true });
  await expect(confirm).toContainText('Привязка, проверка и маркировка позиции сбросятся.');
  await expect(confirm.getByRole('alert', { name: 'Зависимые устройства' })).toHaveCount(0);
  await button(confirm, 'Отмена').click();
  await expect(confirm).toHaveCount(0);
  expect((await stored(page, 'a8')).bound.H1).toBeDefined();
});

test('возвращённый в работу 502 (Р-130): замена исполнительного – как в обычной сборке', async ({
  page,
}) => {
  let dialog = await openApartment(page, 'engineer', '502');
  await button(dialog, 'Вернуть в работу').click();
  const form = page.getByRole('dialog', { name: /Вернуть в работу · квартира 502/ });
  await form.getByRole('textbox', { name: 'Причина возврата' }).fill('Заменить выключатель S2');
  await button(form, 'Продолжить').click();
  await button(
    page.getByRole('dialog', { name: 'Вернуть квартиру 502 в работу?' }),
    'Вернуть в работу',
  ).click();
  await expect.poll(async () => (await stored(page, 'a10'))?.phase).toBe('packing');
  dialog = await openApartment(page, 'w2', '502');
  await stage(dialog, '^\\d?\\s*Устройства');
  await choose(dialog, 'S2');
  await button(dialog, 'Заменить устройство').click();
  const confirm = page.getByRole('dialog', { name: 'Заменить устройство S2?', exact: true });
  await button(confirm, 'Отключить устройство').click();
  await expect(confirm).toHaveCount(0);
  const row = await stored(page, 'a10');
  expect(row.bound.S2).toBeUndefined();
  expect(row.phase).toBe('devices');
  expect(row.deviceStageHistory.at(-1)).toMatchObject({
    to: 'devices',
    reason: 'assembly-replace',
    code: 'S2',
  });
  expect(row.finalChecks).toBeUndefined();
  expect(row.packing).toBeUndefined();
  await expect(
    tree(dialog).getByRole('button', { name: /^S2 · .*Экземпляр не назначен · Не назначено$/ }),
  ).toBeVisible();
});

test('сервис 303: замена сбрасывает проверки только заменённого устройства, упаковка сохраняется', async ({
  page,
}) => {
  // Р-131: инженер возвращает отгруженный 303 (К9) в работу – это сервис, этап по умолчанию
  // «Проверка комплекта»; замена возвращает мастер на «Устройства».
  const card = await openApartment(page, 'engineer', '303');
  await button(card, 'Вернуть в работу').click();
  const form = page.getByRole('dialog', { name: 'Вернуть в работу · квартира 303' });
  await form.getByRole('textbox', { name: 'Описание работ', exact: true }).fill('Заменить датчик');
  await pickSelect(form, 'Наладчик', 'Наладчик 2');
  await button(form, 'Продолжить').click();
  const sure = page.getByRole('dialog', { name: 'Вернуть квартиру 303 в работу?' });
  await button(sure, 'Вернуть в работу').click();
  await expect(sure).toHaveCount(0);
  const before = await stored(page, 'a12');
  expect(before.phase).toBe('tests');

  const dialog = await openApartment(page, 'w2', '303');
  await expect(button(dialog, 'Приостановить работу')).toBeVisible();
  const devices = before.snapshot.positions.filter((p) => !p.type.startsWith('head-'));
  const [target, other] = devices.filter((p) => before.bound[p.code]);
  const otherKeys = Object.keys(before.deviceChecks || {}).filter(
    (k) => k.split('~')[0] === other.code,
  );
  await stage(dialog, '^\\d?\\s*Устройства');
  await choose(dialog, target.code);
  await button(dialog, 'Заменить устройство').click();
  const confirm = page.getByRole('dialog', { name: `Заменить устройство ${target.code}?` });
  await expect(confirm).toContainText('Пройденные проверки других устройств сохраняются');
  await button(confirm, 'Отключить устройство').click();
  await expect(confirm).toHaveCount(0);
  const row = await stored(page, 'a12');
  expect(row.bound[target.code]).toBeUndefined();
  expect(Object.keys(row.deviceChecks || {}).some((k) => k.split('~')[0] === target.code)).toBe(
    false,
  );
  for (const key of otherKeys) expect(row.deviceChecks[key]).toEqual(before.deviceChecks[key]);
  expect(row.readySnapshot).toEqual(before.readySnapshot);
  expect(row.deviceStageHistory.at(-1)).toMatchObject({
    reason: 'service-reset',
    code: target.code,
  });
});
