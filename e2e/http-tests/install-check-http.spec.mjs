// Р-138 через HTTP-сборку: после «Монтаж подтверждён» в карточке шаг 6 остаётся открытым,
// а «Пригласить» в реестре становится доступной сразу – без ожидания опроса обзора (30 с).
import { test, expect } from '@playwright/test';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });

test.beforeEach(async ({ request }) => {
  expect((await request.post('/stand/reset')).ok()).toBe(true);
});

test('HTTP: менеджер отмечает монтаж квартиры 303 – шаг 6 открыт, «Пригласить» доступна', async ({
  page,
}) => {
  await page.goto('/stand/login?actor=manager');
  await expect(button(page, 'Обновить данные')).toBeEnabled();
  await button(page, 'Взять себе квартиру 303').click();
  const invite = button(page, 'Пригласить в квартиру 303');
  await expect(invite).toBeDisabled();
  await page.getByRole('tab', { name: /^Все \(/ }).click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill('303');
  await button(page, 'Открыть').click();
  const card = page.getByRole('region', { name: 'Карточка наладки', exact: true });
  const tabs = card.getByRole('tablist', { name: 'Этапы наладки' }).getByRole('tab');
  await tabs.last().click();
  const confirm = card.getByRole('tabpanel').getByRole('checkbox', { name: 'Монтаж подтверждён' });
  await confirm.click({ force: true });
  await expect(confirm).toBeChecked();
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
  await expect(card.getByRole('tabpanel')).toHaveAccessibleName('Проверка монтажа');
  await button(page, 'Вернуться в реестр').click();
  await expect(invite).toBeEnabled();
});
