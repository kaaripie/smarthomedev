import { test, expect } from '@playwright/test';

const api = '/api/cabinet/v1';

test('HTTP: стенд отдаёт INSTALLER_REQUIRED как 422 с reason, ревизия не меняется', async ({
  page,
}) => {
  const request = page.request;
  expect((await request.post('/stand/reset')).ok()).toBe(true);
  // Р-14 (18.12): наладчика назначает РП интегратора, не администратор.
  await page.goto('/stand/login?actor=rp');
  const session = await (await request.get(api + '/session')).json();
  const registry = await (await request.get(api + '/registry?objectId=o1')).json();
  const result = await request.post(api + '/commands/assign', {
    headers: { 'X-CSRF-Token': session.csrfToken },
    data: {
      objectId: 'o1',
      kind: 'worker',
      ids: [registry.rows[0].id],
      expectedRevision: registry.revision,
    },
  });
  expect(result.status()).toBe(422);
  const body = await result.json();
  expect(body.error.code).toBe('INSTALLER_REQUIRED');
  expect(body.error.reason).toBe('INSTALLER_REQUIRED');
  const after = await (await request.get(api + '/registry?objectId=o1')).json();
  expect(after.revision).toBe(registry.revision);
});
