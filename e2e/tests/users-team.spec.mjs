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
test('сохранение объекта: уведомление в правом нижнем углу закрывается кнопкой или через пять секунд', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await actor(page, 'Администратор');
  await section(page, 'Об объекте').click();
  const save = button(page, 'Сохранить');
  await expect(save).toBeVisible();
  const heading = await page.getByRole('heading', { name: 'Объект 1', exact: true }).boundingBox();
  const refresh = await button(page, 'Обновить данные').boundingBox();
  expect(refresh.x).toBeGreaterThan(heading.x + heading.width);
  expect(Math.abs(refresh.y + refresh.height / 2 - heading.y - heading.height / 2)).toBeLessThan(2);
  const top = (await save.boundingBox()).y;
  await save.click();
  const note = page
    .getByRole('status', { name: 'Уведомление' })
    .filter({ hasText: 'Данные объекта сохранены' });
  await expect(note).toBeVisible();
  await expect
    .poll(async () => {
      const r = await note.boundingBox();
      return !!r && r.x > 720 && r.y > 500 && r.x + r.width <= 1440 && r.y + r.height <= 1000;
    })
    .toBe(true);
  expect((await save.boundingBox()).y).toBe(top);
  await page.screenshot({ path: 'test-results/s1-notification-1440.png', animations: 'disabled' });
  await button(note, 'Закрыть уведомление').click();
  await expect(note).toHaveCount(0);
  await save.click();
  await expect(note).toBeVisible();
  await expect(note).toHaveCount(0, { timeout: 7500 });
});
test('из главной: администратор создаёт сотрудника без объектов и подтверждает его включение в команду', async ({
  page,
}, info) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await actor(page, 'Администратор');
  await section(page, 'Пользователи').click();
  const editTeam = button(page, 'Состав команды');
  await expect(editTeam).toBeVisible();
  expect(Math.abs((await editTeam.boundingBox()).height - 40)).toBeLessThanOrEqual(1);
  await editTeam.click();
  const team = dialog(page, 'Состав команды · Объект 1');
  await button(team, 'Нет нужного сотрудника? Создать в реестре').click();
  const form = dialog(page, 'Создание сотрудника');
  await form.getByRole('textbox', { name: 'Имя и отчество', exact: true }).fill('Учебный');
  await form.getByRole('textbox', { name: 'Фамилия', exact: true }).fill('Менеджер');
  await form
    .getByRole('textbox', { name: 'E-mail', exact: true })
    .fill(['team-e2e', 'example.invalid'].join('@'));
  // Р-137: администратор заводит только менеджеров застройщика и РП интегратора.
  await expect(form.getByRole('checkbox', { name: 'Наладчик', exact: true })).toHaveCount(0);
  await expect(form.getByRole('checkbox', { name: 'Инженер', exact: true })).toHaveCount(0);
  await expect(form.getByRole('checkbox', { name: 'РП интегратора', exact: true })).toBeVisible();
  await check(form, 'Менеджер застройщика');
  await button(form, 'Создать сотрудника').click();
  await check(team, 'Включить Учебный Менеджер');
  await button(team, 'Применить изменения').click();
  const confirm = dialog(page, 'Подтвердить состав команды');
  await expect(confirm.getByRole('row').filter({ hasText: 'Учебный Менеджер' })).toContainText(
    'Добавить в объект',
  );
  await confirm.screenshot({ path: info.outputPath('team-confirmation.png') });
  await button(confirm, 'Применить').click();
  await expect(confirm).toHaveCount(0);
  const saved = page
    .getByRole('status', { name: 'Уведомление' })
    .filter({ hasText: 'Состав команды обновлён' });
  await expect(saved).toBeVisible();
  await expect
    .poll(() =>
      saved.evaluate((node) => {
        const surface = node.firstElementChild;
        const css = getComputedStyle(surface);
        const box = surface.getBoundingClientRect();
        return (
          css.boxShadow !== 'none' &&
          css.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
          Number.parseFloat(css.borderLeftWidth) > 0 &&
          box.width >= 320 &&
          Math.abs(box.width - node.getBoundingClientRect().width) < 1
        );
      }),
    )
    .toBe(true);
  await page.screenshot({ path: 'test-results/s2-team-1440.png', animations: 'disabled' });
  const person = page
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name: 'Убрать из объекта', exact: true }) })
    .first();
  const remove = person.getByRole('button', { name: 'Убрать из объекта', exact: true });
  await expect(remove).toBeVisible();
  const rowBox = await remove.boundingBox();
  expect(Math.abs(rowBox.height - 24)).toBeLessThanOrEqual(1);
  const cellBox = await person.getByRole('cell').last().boundingBox();
  expect(cellBox.x + cellBox.width - rowBox.x - rowBox.width).toBeLessThan(20);
  const notificationText = saved.getByText('Состав команды обновлён', { exact: true });
  expect(
    await notificationText.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length;
    }),
  ).toBe(1);
  const profile = page.getByRole('combobox', { name: 'Меню профиля' });
  // Администратор демо – Ольга Миронова (РП застройщика, Р-137).
  await expect(profile).toHaveText('ОМ');
  expect(
    await profile.evaluate((node) => {
      const surface = node.firstElementChild;
      const box = surface.getBoundingClientRect();
      const radius = getComputedStyle(surface).borderTopLeftRadius;
      return (
        Math.abs(box.width - box.height) < 1 &&
        (radius === '50%' || Number.parseFloat(radius) >= box.width / 2)
      );
    }),
  ).toBe(true);
  const avatar = await profile.boundingBox();
  expect(avatar.width).toBeGreaterThanOrEqual(34);
  expect(avatar.width).toBeLessThanOrEqual(38);
  await expect(profile).toHaveAttribute('aria-expanded', 'false');
  await page.screenshot({ path: 'test-results/s5-avatar-1440.png', animations: 'disabled' });
  await profile.focus();
  await profile.press('Enter');
  await expect(page.getByRole('option', { name: 'Мой профиль' })).toBeVisible();
  await page.screenshot({
    path: 'test-results/s4-notification-avatar-1440.png',
    animations: 'disabled',
  });
  await page.reload();
  await actor(page, 'Администратор');
  await section(page, 'Пользователи').click();
  await expect(
    page.getByRole('table').getByRole('row').filter({ hasText: 'Учебный Менеджер' }),
  ).toContainText('Менеджер застройщика');
  await button(page, 'Все сотрудники').click();
  await expect(page.getByRole('heading', { name: 'Все сотрудники', exact: true })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Учебный Менеджер' })).toContainText(
    'Объект 1',
  );
  await actor(page, 'Инженер');
  await section(page, 'Пользователи').click();
  await expect(button(page, 'Состав команды')).toHaveCount(0);
  await expect(button(page, 'Все сотрудники')).toHaveCount(0);
  expect(errors).toEqual([]);
});
