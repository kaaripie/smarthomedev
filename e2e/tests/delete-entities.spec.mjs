// Р-03 «Удалить квартиру можно только в К1 и К2» (инженер, карточка из «Квартир») и Р-04 «Удалить
// объект можно только без отгруженных квартир, иначе – архив объекта» (администратор, «Об объекте»).
import { test, expect } from '@playwright/test';
import { selectDemoActor } from '../helpers/demo-actor.mjs';
import { initialRegistryState } from '../../frontend/src/demo/initial-state.ts';

const KEY = 'smarthome-sdds-registry-v1';
/** Р-128: демоданные, где в «Объект 1» нет отгрузок, но идёт наладка и работы. */
async function seedUnshippedWork(page) {
  const state = initialRegistryState();
  for (const row of state.rows) {
    delete row.shipped;
    delete row.resident;
  }
  await page.addInitScript(
    ({ key, value }) => {
      if (!sessionStorage.getItem('delete-seeded')) {
        localStorage.setItem(key, JSON.stringify(value));
        sessionStorage.setItem('delete-seeded', '1');
      }
    },
    { key: KEY, value: state },
  );
}

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const card = (page) => page.getByRole('region', { name: /^Квартира \S+$/ });
const registry = (page) => page.getByRole('region', { name: 'Реестр квартир', exact: true });
const toast = (page) => page.getByRole('status', { name: 'Уведомление' }).last();

/** Модалка непрозрачна: фон поверхности окна – сплошной цвет. */
async function expectOpaque(dialog) {
  const alpha = await dialog.evaluate((el) => {
    const surface = el.closest('[role="dialog"]') || el;
    const color = getComputedStyle(surface).backgroundColor;
    const parts = color.match(/[\d.]+/g).map(Number);
    return parts.length > 3 ? parts[3] : 1;
  });
  expect(alpha).toBe(1);
}

test('Р-03: инженер удаляет квартиру в К1 и К2 с подтверждением', async ({ page }) => {
  await page.goto('/');
  for (const [id, number] of [
    ['a1', '101'],
    ['a2', '102'],
  ]) {
    const row = registry(page)
      .getByRole('row')
      .filter({ hasText: new RegExp(`^\\s*${number}\\b`) });
    await page.goto('/#/objects/o1/apartments');
    await expect(row).toHaveCount(1);
    await page.goto('/#/objects/o1/apartments/' + id);
    const remove = button(card(page), 'Удалить квартиру');
    await expect(remove).toBeVisible();
    await expect(remove).toHaveClass(/cab-danger-button/);
    await remove.click();
    const dialog = page.getByRole('dialog', { name: `Удалить квартиру ${number}?` });
    await expect(dialog).toBeVisible();
    await expectOpaque(dialog);
    await expect(button(dialog, 'Отмена')).toBeFocused();
    await expect(button(dialog, 'Удалить')).toHaveClass(/cab-danger-button/);
    if (id === 'a1') {
      // Отмена ничего не удаляет.
      await button(dialog, 'Отмена').click();
      await expect(dialog).toHaveCount(0);
      await expect(card(page)).toBeVisible();
      await remove.click();
    }
    await button(page.getByRole('dialog'), 'Удалить').click();
    await expect(toast(page)).toContainText(`Квартира ${number} удалена`);
    await expect(card(page)).toHaveCount(0);
    await expect(row).toHaveCount(0);
  }
  // Перезагрузка: удаление сохранено, демоданные читаются без ошибки.
  await page.reload();
  await expect(registry(page)).toBeVisible();
  await expect(page.getByText('Повреждены демоданные')).toHaveCount(0);
  await expect(registry(page).getByRole('row').filter({ hasText: '201' })).not.toHaveCount(0);
});

test('Р-03: вне К1, К2 и у других ролей кнопки удаления квартиры нет', async ({ page }) => {
  await page.goto('/');
  for (const id of ['a3', 'a4', 'a6', 'a7']) {
    await page.goto('/#/objects/o1/apartments/' + id);
    await expect(card(page)).toBeVisible();
    await expect(button(card(page), 'Удалить квартиру')).toHaveCount(0);
  }
  for (const actor of ['admin', 'rp']) {
    await page.goto('/');
    await selectDemoActor(page, actor);
    await page.goto('/#/objects/o1/apartments/a1');
    await expect(card(page)).toBeVisible();
    await expect(button(card(page), 'Удалить квартиру')).toHaveCount(0);
  }
});

test('Р-04: администратор удаляет объект без отгруженных квартир', async ({ page }) => {
  await page.goto('/');
  await selectDemoActor(page, 'admin');
  await page.goto('/#/objects/o2/info');
  const section = page.getByRole('region', { name: 'Удаление и архив' });
  await expect(section).toContainText('Отгруженных квартир нет');
  await expect(button(section, 'Перевести в архив')).toHaveCount(0);
  const remove = button(section, 'Удалить объект');
  await expect(remove).toHaveClass(/cab-danger-button/);
  await remove.click();
  const dialog = page.getByRole('dialog', { name: 'Удалить объект «Объект 2»?' });
  await expectOpaque(dialog);
  await expect(button(dialog, 'Отмена')).toBeFocused();
  await button(dialog, 'Удалить').click();
  await expect(toast(page)).toContainText('Объект «Объект 2» удалён');
  await expect(page).not.toHaveURL(/objects\/o2\//);
  const picker = page.locator('.cab-objects').getByRole('combobox');
  await picker.click();
  await expect(page.getByRole('tree').getByText('Объект 2', { exact: true })).toHaveCount(0);
});

test('Р-04: объект с отгруженными квартирами – только архив, затем только чтение', async ({
  page,
}) => {
  await page.goto('/');
  await selectDemoActor(page, 'admin');
  await page.goto('/#/objects/o1/info');
  const section = page.getByRole('region', { name: 'Удаление и архив' });
  await expect(section).toContainText('Отгружено квартир: 4');
  await expect(button(section, 'Удалить объект')).toHaveCount(0);
  const archive = button(section, 'Перевести в архив');
  await expect(archive).toHaveClass(/cab-danger-button/);
  await archive.click();
  const dialog = page.getByRole('dialog', { name: 'Перевести объект «Объект 1» в архив?' });
  await expectOpaque(dialog);
  await button(dialog, 'Перевести в архив').click();
  await expect(toast(page)).toContainText('Объект «Объект 1» переведён в архив');
  // Р-128: после архивации у администратора остаётся только «Вернуть из архива».
  await expect(button(section, 'Перевести в архив')).toHaveCount(0);
  await expect(page.getByText('В архиве', { exact: true })).toBeVisible();
  await expect(page.getByText(/Объект в архиве: реквизиты не меняются/)).toBeVisible();
  await expect(page.locator('.cab-objects').getByRole('combobox')).toHaveValue('Объект 1 · архив');
  // Р-128: «Вернуть из архива» – вторичная кнопка SDDS, с подтверждением.
  const restoreSection = page.getByRole('region', { name: 'Удаление и архив' });
  const restore = button(restoreSection, 'Вернуть из архива');
  await expect(restore).toBeVisible();
  await expect(restore).not.toHaveClass(/cab-danger-button/);
  await restore.click();
  const back = page.getByRole('dialog', { name: 'Вернуть объект «Объект 1» из архива?' });
  await expectOpaque(back);
  await expect(button(back, 'Отмена')).toBeFocused();
  await button(back, 'Отмена').click();
  await expect(back).toHaveCount(0);
  await expect(page.getByText('В архиве', { exact: true })).toBeVisible();
  await restore.click();
  await button(page.getByRole('dialog'), 'Вернуть из архива').click();
  await expect(toast(page)).toContainText('Объект «Объект 1» возвращён из архива');
  await expect(page.getByText('В архиве', { exact: true })).toHaveCount(0);
  await expect(page.locator('.cab-objects').getByRole('combobox')).toHaveValue('Объект 1');
  await expect(button(restoreSection, 'Перевести в архив')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Адрес объекта' })).toBeEditable();
  // Снова в архив – для проверки запретов инженеру.
  await button(restoreSection, 'Перевести в архив').click();
  await button(page.getByRole('dialog'), 'Перевести в архив').click();
  await expect(page.getByText('В архиве', { exact: true })).toBeVisible();
  // Инженер: в архивном объекте нет ни добавления, ни удаления квартир.
  await selectDemoActor(page, 'engineer');
  await page.goto('/#/objects/o1/apartments');
  await expect(registry(page)).toBeVisible();
  await expect(button(page, 'Добавить квартиру')).toHaveCount(0);
  await page.goto('/#/objects/o1/apartments/a1');
  await expect(card(page)).toBeVisible();
  await expect(button(card(page), 'Удалить квартиру')).toHaveCount(0);
});

test('Р-128: без отгрузок, но с наладкой – «Удалить объект» недоступна, причина под кнопкой', async ({
  page,
}) => {
  await seedUnshippedWork(page);
  await page.goto('/');
  await selectDemoActor(page, 'admin');
  await page.goto('/#/objects/o1/info');
  const section = page.getByRole('region', { name: 'Удаление и архив' });
  const remove = button(section, 'Удалить объект');
  await expect(remove).toBeDisabled();
  await expect(remove).toHaveClass(/cab-danger-button/);
  await expect(button(section, 'Перевести в архив')).toHaveCount(0);
  const note = section.locator('#uo-lifecycle-blocker');
  await expect(note).toHaveText(
    /^Удалить нельзя: на объекте идут наладка или работы – квартиры 201, /,
  );
  await expect(remove).toHaveAttribute('aria-describedby', 'uo-lifecycle-blocker');
  await expect(section).not.toContainText('объект можно удалить');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
