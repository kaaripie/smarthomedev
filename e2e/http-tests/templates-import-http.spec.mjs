import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const api = '/api/cabinet/v1';
const file = readFileSync(
  new URL('../../frontend/src/templates/fixtures/import/hall.json', import.meta.url),
);

test('HTTP: инженер видит квартиры версии и импортирует независимый черновик; admin читает квартиры версии, но не может импортировать напрямую', async ({
  page,
}) => {
  const request = page.request;
  expect((await request.post('/stand/reset')).ok()).toBe(true);
  await page.goto('/stand/login?actor=engineer');
  await page.getByRole('link', { name: 'Шаблоны', exact: true }).click();
  await page.getByRole('button', { name: 'Квартиры с версией v2: 5' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('tbody tr')).toHaveCount(5);
  await dialog.getByRole('button', { name: 'Закрыть' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Импорт файлов' }).click();
  await (await chooser).setFiles({ name: 'hall.json', mimeType: 'application/json', buffer: file });
  await expect(dialog).toContainText('Успешно прочитано: 1');
  await dialog.getByRole('button', { name: 'Импортировать выбранные' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Импортировано черновиков: 1' }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByText('Студия у окна • импорт', { exact: true })).toBeVisible();
  await page.goto('/stand/login?actor=admin');
  const session = await (await request.get(api + '/session')).json();
  const registry = await (await request.get(api + '/registry?objectId=o1')).json();
  const call = (path, args) =>
    request.post(api + path, {
      headers: { 'X-CSRF-Token': session.csrfToken },
      data: { objectId: 'o1', ...args },
    });
  // Квартиры версии – право чтения шаблонов объекта (F10a): администратору доступно.
  const applied = await call('/queries/template-applied-apartments', { templateId: 't1' });
  expect(applied.status()).toBe(200);
  expect((await applied.json()).rows.length).toBeGreaterThan(0);
  // Проверка и импорт файлов – право записи (только инженер).
  for (const [path, args] of [
    [
      '/queries/template-import-preview',
      { files: [{ name: 'hall.json', size: file.length, text: file.toString() }] },
    ],
    [
      '/commands/commit-template-import',
      {
        files: [{ name: 'hall.json', size: file.length, text: file.toString() }],
        selected: [0],
        expectedRevision: registry.revision,
      },
    ],
  ]) {
    const result = await call(path, args);
    expect(result.status()).toBe(403);
    expect((await result.json()).error.reason).toBe('TEMPLATES_WRITE_DENIED');
  }
  const after = await (await request.get(api + '/registry?objectId=o1')).json();
  expect(after.revision).toBe(registry.revision);
});
