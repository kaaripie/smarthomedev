import { expect } from '@playwright/test';

// Р-138/Р-139 (18.12): до приглашения жителя менеджер отмечает «Монтаж подтверждён»
// в шаге карточки «Проверка монтажа». Хелпер – из строки реестра квартиры и обратно.
export async function confirmInstall(page, number) {
  const row = page.getByRole('row').filter({
    has: page.getByRole('checkbox', { name: `Выбрать квартиру ${number}`, exact: true }),
  });
  await row.getByRole('button', { name: /^(Открыть|Сведения)$/ }).click();
  const card = page.getByRole('region', { name: 'Карточка наладки', exact: true });
  await card
    .getByRole('tablist', { name: 'Этапы наладки' })
    .getByRole('tab', { name: 'Проверка монтажа', exact: true })
    .click();
  const confirm = card
    .getByRole('tabpanel')
    .getByRole('checkbox', { name: 'Монтаж подтверждён', exact: true });
  await confirm.click({ force: true });
  await expect(confirm).toBeChecked();
  await page.getByRole('button', { name: 'Вернуться в реестр', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Квартиры', level: 1 })).toBeVisible();
}
