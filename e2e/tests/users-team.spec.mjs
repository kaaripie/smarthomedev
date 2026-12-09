import { test, expect } from '@playwright/test';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const dialog = (page, name) => page.getByRole('dialog', { name, exact: true });
const section = (page, name) =>
  page
    .getByRole('navigation', { name: 'Разделы объекта' })
    .getByRole('link', { name, exact: true });
async function actor(page, name) {
  await page.locator('.role').getByRole('combobox').click();
  await page.getByRole('tree').getByText(name, { exact: true }).click();
}
async function check(scope, name) {
  const field = scope.getByRole('checkbox', { name, exact: true });
  await expect(field).not.toBeChecked();
  await field.focus();
  await field.press('Space');
  await expect(field).toBeChecked();
}
test('из главной: администратор создаёт сотрудника без объектов и подтверждает его включение в команду', async ({
  page,
}, info) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await actor(page, 'Администратор');
  await section(page, 'Пользователи').click();
  await button(page, 'Состав команды').click();
  const team = dialog(page, 'Состав команды · Объект 1');
  await button(team, 'Нет нужного сотрудника? Создать в реестре').click();
  const form = dialog(page, 'Создание сотрудника');
  await form.getByRole('textbox', { name: 'Имя и отчество', exact: true }).fill('Учебный');
  await form.getByRole('textbox', { name: 'Фамилия', exact: true }).fill('Наладчик');
  await form
    .getByRole('textbox', { name: 'E-mail', exact: true })
    .fill(['team-e2e', 'example.invalid'].join('@'));
  await check(form, 'Наладчик');
  await button(form, 'Создать сотрудника').click();
  await check(team, 'Включить Учебный Наладчик');
  await button(team, 'Применить изменения').click();
  const confirm = dialog(page, 'Подтвердить состав команды');
  await expect(confirm.getByRole('row').filter({ hasText: 'Учебный Наладчик' })).toContainText(
    'Добавить в объект',
  );
  await confirm.screenshot({ path: info.outputPath('team-confirmation.png') });
  await button(confirm, 'Применить').click();
  await expect(confirm).toHaveCount(0);
  await page.reload();
  await actor(page, 'Администратор');
  await section(page, 'Пользователи').click();
  await expect(
    page.getByRole('table').getByRole('row').filter({ hasText: 'Учебный Наладчик' }),
  ).toContainText('Наладчик');
  await button(page, 'Все сотрудники').click();
  await expect(page.getByRole('heading', { name: 'Все сотрудники', exact: true })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Учебный Наладчик' })).toContainText(
    'Объект 1',
  );
  await actor(page, 'Инженер');
  await section(page, 'Пользователи').click();
  await expect(button(page, 'Состав команды')).toHaveCount(0);
  await expect(button(page, 'Все сотрудники')).toHaveCount(0);
  expect(errors).toEqual([]);
});
