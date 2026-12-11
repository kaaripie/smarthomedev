// Опасные действия – один стиль DangerButton: заливка вторичной кнопки, текст критическим токеном,
// при наведении – критический оттенок фона; контраст текста не ниже WCAG AA (4,5:1).
import { test, expect } from '@playwright/test';
import { pickSelect } from '../helpers/select.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });

/** Цвета кнопки: текст и фон, наложенный на белую карточку. */
const colors = (locator) =>
  locator.evaluate((el) => {
    const rgb = (value) => {
      const [r, g, b, a = 1] = value.match(/[\d.]+/g).map(Number);
      return [r, g, b].map((c) => c * a + 255 * (1 - a));
    };
    const lum = (c) =>
      c
        .map((v) => v / 255)
        .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const style = getComputedStyle(el);
    const fg = lum(rgb(style.color));
    const bg = lum(rgb(style.backgroundColor));
    return {
      color: style.color,
      background: style.backgroundColor,
      contrast: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05),
    };
  });

test('опасные кнопки редактора: один стиль, вторичная заливка, контраст AA', async ({ page }) => {
  await page.goto('/#/objects/o1/templates/t1');
  await button(page, 'Новая версия шаблона').click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
  const tree = page.getByRole('complementary', { name: 'Структура квартиры' });
  await button(tree, '＋ Группа').click();
  const modal = page.getByRole('dialog', { name: 'Добавить группу' });
  await modal.getByRole('textbox', { name: 'Название группы' }).fill('Свет');
  await pickSelect(modal, 'Комната группы', 'Гостиная');
  await pickSelect(modal, 'Устройство 1', 'Верхний свет · S1 · Гостиная');
  await pickSelect(modal, 'Устройство 2', 'Ночник в холле · S2 · Холл');
  await button(modal, 'Сохранить').click();
  await expect(modal).toHaveCount(0);

  const secondary = await colors(button(page, 'Сохранить черновик'));
  const dissolve = button(page.getByTestId('group-card'), 'Расформировать группу');
  const draft = button(page, 'Удалить черновик');
  const found = [];
  for (const action of [dissolve, draft]) found.push(await colors(action));
  await tree.getByRole('button', { name: /Ночник в холле/ }).click();
  const remove = button(page, 'Удалить устройство');
  found.push(await colors(remove));

  for (const [i, c] of found.entries()) {
    expect(c.background, 'заливка вторичной кнопки #' + i).toBe(secondary.background);
    expect(c.color, 'одинаковый критический текст #' + i).toBe(found[0].color);
    expect(c.color).not.toBe(secondary.color);
    expect(c.contrast, 'контраст #' + i).toBeGreaterThanOrEqual(4.5);
  }
  for (const action of [remove, draft]) {
    await expect(action).toHaveClass(/cab-danger-button/);
    await action.hover();
    const hover = await colors(action);
    expect(hover.background).not.toBe(secondary.background);
    expect(hover.contrast, 'контраст при наведении').toBeGreaterThanOrEqual(4.5);
  }
  await page.mouse.move(0, 0);
  // Подтверждение расформирования – та же опасная кнопка «ОК».
  await tree.getByRole('button', { name: 'Группа «Свет»' }).click();
  await button(page.getByTestId('group-card'), 'Расформировать группу').click();
  const confirm = page.getByRole('dialog');
  await expect(confirm).toContainText('Расформировать группу «Свет»?');
  await expect(button(confirm, 'ОК')).toHaveClass(/cab-danger-button/);
});
