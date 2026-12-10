import { test, expect } from '@playwright/test';
import { migrateRegistryState } from '../../frontend/src/api/registry-state.mjs';
import { initialRegistryState } from '../../frontend/src/demo/initial-state.mjs';
import { settledDrawer } from '../helpers/drawer.mjs';
import { versionWithWork } from '../helpers/version-with-work.mjs';
import { seedVersionEpisodes } from '../../frontend/src/templates/fixtures/version-episodes.mjs';

const KEY = 'smarthome-sdds-registry-v1';
for (const [number, kind] of [
  ['301', 'rework'],
  ['302', 'service'],
]) {
  test(`visual evidence: ${kind} before, preview and confirmed`, async ({ page }, info) => {
    const state = initialRegistryState();
    const current = state.templates.find((item) => item.id === 't1');
    state.templates.push(versionWithWork(current, 't1-visual-v3'));
    Object.assign(
      state.rows.find((row) => row.id === 'a5'),
      {
        tpl: current.id,
        version: current.version,
        snapshot: structuredClone(current),
      },
    );
    const valid = migrateRegistryState(seedVersionEpisodes(state));
    await page.addInitScript(
      ({ key, value }) => {
        if (location.origin !== 'http://127.0.0.1:4173') return;
        if (!sessionStorage.getItem('visual-seeded')) {
          localStorage.setItem(key, JSON.stringify(value));
          sessionStorage.setItem('visual-seeded', '1');
        }
      },
      { key: KEY, value: valid },
    );
    const button = (name) => page.getByRole('button', { name, exact: true });
    const capture = async (name) => {
      if (process.env.E2E_VISUAL !== '1') return;
      await settledDrawer(page);
      const body = await page.screenshot({ fullPage: true });
      await info.attach(`${kind}-${name}`, { body, contentType: 'image/png' });
    };
    await page.goto('/');
    await page.getByRole('tab', { name: /^Все \(/ }).click();
    await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(number);
    await button('Открыть').click();
    await expect(
      page.getByRole('heading', { name: `Квартира ${number}`, exact: true }),
    ).toBeVisible();
    await expect(button('Применить новую')).toBeVisible();
    await capture('before');
    await button('Применить новую').click();
    await button('Проверить последствия решения').click();
    await expect(
      page.getByRole('region', { name: 'Подтверждение решения инженера', exact: true }),
    ).toBeVisible();
    await capture('preview');
    await button('Подтвердить решение').click();
    await expect(page.getByRole('status').filter({ hasText: 'Решение сохранено.' })).toBeVisible();
    const panel = page.getByRole('region', { name: `Квартира ${number}`, exact: true });
    await expect(panel).toBeVisible();
    await expect(panel.locator('.apartment-intro')).toContainText('v2');
    await expect(
      panel.getByRole('tablist', { name: 'Этапы наладки' }).getByRole('tab'),
    ).toHaveCount(5);
    await expect(panel).toContainText(
      kind === 'service' ? 'Назначен сервис' : 'Назначена доработка',
    );
    await expect(panel).toContainText('v3');
    await capture('confirmed');
  });
}
