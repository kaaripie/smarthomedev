import { expect, test } from '@playwright/test';
import { selectDemoActor } from '../helpers/demo-actor.mjs';

// Р-134: «Назначить/Сменить наладчика» в шапке карточки квартиры – та же команда, предпросмотр
// и подтверждение, что в реестре; доступность и причину отказа выдаёт API ЛК.

async function openCard(page, actor, row) {
  await page.goto('/');
  await selectDemoActor(page, actor);
  await page.goto('/#/objects/o1/apartments/' + row);
  const head = page.locator('.panel-heading');
  await expect(head.getByRole('heading', { name: /^Квартира / })).toBeVisible();
  await expect(page.getByText('Загрузка карточки наладки…')).toHaveCount(0);
  return head;
}

const headButton = (head) => head.getByRole('button', { name: /^(Назначить|Сменить) наладчика$/ });

async function assignFromCard(page, head, label, number, worker) {
  await head.getByRole('button', { name: label, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Назначение наладчика' });
  const preview = dialog.getByRole('region', { name: 'Подтверждение назначения' });
  await expect(preview).toContainText(`Квартира ${number}: Доступна`);
  await expect(preview).toContainText('Выбрано: 1. Доступно: 1. Исключено: 0.');
  await expect(button(preview, 'Подтвердить назначение')).toBeDisabled();
  await preview.getByRole('combobox').click();
  await page.getByRole('tree').getByText(worker, { exact: true }).click();
  await button(preview, 'Подтвердить назначение').click();
  await expect(dialog).toHaveCount(0);
  await expect(head).toContainText('Наладчик: ' + worker);
  await expect(button(head, 'Сменить наладчика')).toBeEnabled();
}

const button = (scope, name) => scope.getByRole('button', { name, exact: true });

// Р-14 (18.12): наладчика назначают РП интегратора и инженер; администратор – нет.
for (const actor of ['engineer', 'rp']) {
  test(`${actor}: К1 и К2 – назначение наладчика из карточки`, async ({ page }) => {
    let head = await openCard(page, actor, 'a1');
    await expect(head).toContainText('Наладчик: Не назначен');
    await assignFromCard(page, head, 'Назначить наладчика', '101', 'Наладчик 1');
    head = await openCard(page, actor, 'a2');
    await assignFromCard(page, head, 'Назначить наладчика', '102', 'Наладчик 2');
    // Реестр показывает то же назначение.
    await page.goto('/');
    await expect(page.getByRole('row').filter({ hasText: '102' }).first()).toContainText(
      'Наладчик 2',
    );
  });
}

test('rp: К4 на паузе – смена наладчика из карточки', async ({ page }) => {
  const head = await openCard(page, 'rp', 'a4');
  await expect(head).toContainText('Наладчик: Наладчик 2');
  await assignFromCard(page, head, 'Сменить наладчика', '202', 'Наладчик 1');
});

test('Отмена предпросмотра ничего не меняет', async ({ page }) => {
  const head = await openCard(page, 'engineer', 'a1');
  await button(head, 'Назначить наладчика').click();
  const dialog = page.getByRole('dialog', { name: 'Назначение наладчика' });
  await button(dialog, 'Отмена').click();
  await expect(dialog).toHaveCount(0);
  await expect(head).toContainText('Наладчик: Не назначен');
});

for (const [row, label, reason] of [
  ['a3', 'Сменить наладчика', 'Сначала безопасная пауза'],
  ['a6', 'Сменить наладчика', 'Назначение через сервисное обращение'],
  ['a7', 'Сменить наладчика', 'Комплект у жителя'],
]) {
  test(`engineer: ${row} – кнопка неактивна, причина из API видна`, async ({ page }) => {
    const head = await openCard(page, 'engineer', row);
    const action = button(head, label);
    await expect(action).toBeDisabled();
    await expect(head.getByRole('note', { name: label + ': недоступно' })).toHaveText(reason);
    await expect(action).toHaveAttribute('aria-describedby', /assign-worker-reason-/);
  });
}

test('engineer: К5 – смена наладчика по Р-17 доступна, предпросмотр API', async ({ page }) => {
  const head = await openCard(page, 'engineer', 'a5');
  await expect(button(head, 'Сменить наладчика')).toBeEnabled();
  await button(head, 'Сменить наладчика').click();
  const dialog = page.getByRole('dialog', { name: 'Назначение наладчика' });
  await expect(dialog).toContainText('Квартира 301: Доступна');
  await button(dialog, 'Отмена').click();
});

for (const actor of ['w1', 'manager', 'admin']) {
  test(`${actor}: кнопки назначения в шапке нет`, async ({ page }) => {
    const head = await openCard(page, actor, actor === 'w1' ? 'a3' : 'a6');
    await expect(headButton(head)).toHaveCount(0);
  });
}

test('engineer: кнопка в шапке – как в реестре (Р-14, capabilities.worker)', async ({ page }) => {
  const head = await openCard(page, 'engineer', 'a1');
  await expect(button(head, 'Назначить наладчика')).toBeEnabled();
});

test('Сервис К13: наладчика меняет блок «Сервис» – в шапке кнопки нет, дубля нет', async ({
  page,
}) => {
  const head = await openCard(page, 'engineer', 'a9');
  await expect(headButton(head)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Сменить наладчика', exact: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Открыть назначение' })).toHaveCount(0);
});
