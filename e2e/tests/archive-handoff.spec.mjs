import { test, expect } from '@playwright/test';

test('developer registry → received apartment → frozen channels, PDF, history; no production controls', async ({
  page,
}, info) => {
  const errors = [],
    live = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (/\/horeca\/|\/commands\//.test(r.url())) live.push(r.url());
  });
  await page.goto('/');
  await page.locator('.role').getByRole('combobox').click();
  await page.getByRole('tree').getByText('Менеджер застройщика', { exact: true }).click();
  await page.getByRole('tab', { name: /У жителя/ }).click();
  await page
    .getByRole('row')
    .filter({ hasText: '401' })
    .getByRole('button', { name: /Сведения|Открыть/ })
    .click();
  const card = page.getByRole('region', { name: 'Архивный снимок' });
  await expect(card.getByRole('heading', { name: 'Архив передачи' })).toBeVisible();
  await expect(card).toContainText('Комплект принят жителем');
  await expect(card).toContainText('Менеджер Демо');
  await card.getByRole('button', { name: 'R1 · Реле освещения' }).click();
  const stages = card.getByRole('tablist', { name: 'Этапы завершённого комплекта' });
  await expect(stages.getByRole('tab', { name: 'Устройства', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await card.getByRole('button', { name: 'Канал 2' }).click();
  await expect(card.getByRole('button', { name: 'Канал 2' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(card.getByRole('button', { name: 'Канал 1' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(card).toContainText('Подсветка · Гостиная');
  const file = page.waitForEvent('download');
  await card.getByRole('button', { name: 'Скачать документацию' }).click();
  expect((await file).suggestedFilename()).toBe('KIT-401-document.pdf');
  await expect(
    page
      .getByRole('region', { name: /^Квартира / })
      .getByRole('button', { name: /Вернуть в работу|Передать в сервис|Начать сборку/ }),
  ).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('archive-handoff.png') });
  await page.getByRole('button', { name: 'Вернуться в реестр' }).click();
  await expect(card).toHaveCount(0);
  expect(errors).toEqual([]);
  expect(live).toEqual([]);
});
