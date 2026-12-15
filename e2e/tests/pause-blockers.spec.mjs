import { test, expect } from '@playwright/test';
import { settledDrawer } from '../helpers/drawer.mjs';
import { selectDemoActor } from '../helpers/demo-actor.mjs';

// Пауза без row.problem: настоящий провал канала и структурная блокировка продолжения.
const KEY = 'smarthome-sdds-registry-v1';
const stored = (page, id) =>
  page.evaluate(
    ({ key, id }) => JSON.parse(localStorage.getItem(key)).rows.find((r) => r.id === id),
    { key: KEY, id },
  );
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const shots = process.env.PAUSE_SHOTS_DIR;
const shot = async (page, name) => {
  await page.screenshot({ path: `test-results/${name}`, fullPage: false });
  if (shots) await page.screenshot({ path: `${shots}/${name}`, fullPage: false });
};

async function openApartment(page, actorId, number) {
  await page.goto('/');
  await expect(button(page, 'Обновить данные')).toBeEnabled();
  await selectDemoActor(page, actorId);
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(number);
  await button(page, 'Открыть').click();
  return settledDrawer(page);
}

async function tick(scope, name) {
  const input = scope.getByRole('checkbox', { name, exact: true });
  await expect(input).toBeEnabled();
  await scope
    .locator('label')
    .filter({ hasText: new RegExp(`^${name}$`) })
    .click();
  await expect(input).toBeChecked();
}

test('402: пауза на «Устройствах» с проваленным каналом – наладчик продолжает и проходит проверку заново', async ({
  page,
}) => {
  test.setTimeout(60000);
  const dialog = await openApartment(page, 'w2', '402');
  // Блокировки продолжения нет: плашки нет, кнопка доступна.
  await expect(dialog.getByRole('note', { name: 'Продолжить нельзя' })).toHaveCount(0);
  await expect(button(dialog, 'Продолжить работу')).toBeEnabled();
  const tree = dialog.getByRole('complementary', { name: 'Комнаты и устройства' });
  await tree.getByRole('button', { name: /^S1 · Торшер/ }).click();
  const card = dialog.getByRole('region', { name: 'Позиция S1', exact: true });
  const panel = card.getByRole('region', { name: 'Канал Торшер', exact: true });
  await expect(panel).toContainText('торшер остаётся включённым');
  await panel.scrollIntoViewIfNeeded();
  await shot(page, 'pause-402-tech.png');

  await button(dialog, 'Продолжить работу').click();
  await button(dialog, 'Подтвердить действие').click();
  await expect(page.getByRole('status').filter({ hasText: 'Работа продолжена.' })).toBeVisible();
  await button(panel, 'Причина устранена — повторить проверку').click();
  await button(panel, 'Включить').click();
  await expect(panel).toContainText('Включено');
  await button(panel, 'Выключить').click();
  await expect(panel).toContainText('Выключено');
  await tick(panel, 'Реакция на включение и выключение верная');
  await tick(panel, 'Источник события и канал совпадают');
  await expect(panel).toContainText('Канал завершится автоматически после проверки и маркировки.');
  await expect(button(panel, 'Причина устранена — повторить проверку')).toHaveCount(0);

  const after = await stored(page, 'a8');
  expect('problem' in after).toBe(false);
  expect(after.paused).toBeFalsy();
  expect(after.kitStatus).toBe('K3');
  expect(after.deviceFailures?.['S1~2']).toBeUndefined();
  expect(Object.keys(after.deviceChecks['S1~2'])).toEqual(
    expect.arrayContaining(['commands', 'event', 'functional']),
  );
  expect(after.workSessionHistory.at(-1).action).toBe('resume');
});

test('503: продолжение ждёт решения инженера по v2 – плашка у наладчика, инженер открывает решение', async ({
  page,
}) => {
  test.setTimeout(60000);
  const text = 'Продолжить нельзя: ждём решения инженера по версии шаблона v2. Снимает: инженер.';
  let dialog = await openApartment(page, 'w1', '503');
  let note = dialog.getByRole('note', { name: 'Продолжить нельзя' });
  await expect(note).toHaveText(text);
  await expect(note).toHaveAttribute('data-code', 'TEMPLATE_DECISION_REQUIRED');
  await expect(button(note, 'Открыть решение по версии v2')).toHaveCount(0);
  await expect(button(dialog, 'Продолжить работу')).toBeDisabled();
  await shot(page, 'pause-503-tech.png');

  dialog = await openApartment(page, 'engineer', '503');
  note = dialog.getByRole('note', { name: 'Продолжить нельзя' });
  await expect(note).toContainText(text);
  await shot(page, 'pause-503-engineer.png');
  await button(note, 'Открыть решение по версии v2').click();
  const decision = dialog.locator('#apartment-version-decision');
  await expect(decision).toBeFocused();
  await expect(decision).toBeInViewport();
  await expect(decision).toContainText('v2');
  await expect(
    decision.getByRole('button', { name: 'Оставить как было', exact: true }),
  ).toBeVisible();
  await shot(page, 'pause-503-engineer-decision.png');
});
