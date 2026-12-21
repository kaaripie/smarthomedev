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
  const card = page.getByRole('region', { name: 'Карточка наладки' });
  // Р-05: та же полная карточка, только для чтения – без отдельного архивного вида и без действий.
  await expect(card.getByRole('heading', { name: 'Архив передачи' })).toHaveCount(0);
  // Факты передачи – компактно в шапке квартиры, вне карточки.
  const handoff = page.getByRole('note', { name: 'Передача жителю' });
  await expect(handoff).toContainText('Комплект принят жителем');
  await expect(handoff).toContainText('Менеджер Демо');
  await expect(handoff).toHaveText(/\d{2}\.\d{2}\.\d{4}, \d{2}:\d{2} МСК/);
  await expect(card.getByRole('note', { name: 'Передача жителю' })).toHaveCount(0);
  const stages = card.getByRole('tablist', { name: 'Этапы наладки' });
  // Р-138: пять этапов наладки и шаг менеджера «Проверка монтажа».
  await expect(stages.getByRole('tab')).toHaveCount(6);
  await stages.getByRole('tab', { name: 'Устройства', exact: true }).click();
  await card
    .getByRole('complementary', { name: 'Комнаты и устройства' })
    .getByRole('button', { name: /^S1 ·/ })
    .first()
    .click();
  await expect(stages.getByRole('tab', { name: 'Устройства', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const position = card.locator('.installer-position');
  await expect(position).toContainText('Проверка левая клавиша');
  const channels = card.getByRole('group', { name: 'Каналы устройства', exact: true });
  await channels.getByRole('button', { name: 'Канал 2', exact: true }).click();
  await expect(channels.getByRole('button', { name: 'Канал 2', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(channels.getByRole('button', { name: 'Канал 1', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(position).toContainText('Проверка правая клавиша');
  await expect(position).not.toContainText('Проверка левая клавиша');
  await stages.getByRole('tab', { name: 'Упаковка', exact: true }).click();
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
