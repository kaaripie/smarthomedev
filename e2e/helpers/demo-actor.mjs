import { expect } from '@playwright/test';
import { roles } from '../../frontend/src/domain.ts';
import { createUsersObjectMethods } from '../../frontend/src/users_object/methods.ts';

export async function selectDemoActor(page, actorId, items) {
  const accounts =
    items ?? (await createUsersObjectMethods({ read: () => ({}) }).listDemoAccounts()).items;
  const wanted = accounts.find((account) => account.actorId === actorId);
  expect(wanted, `Unknown demo actor: ${actorId}`).toBeDefined();
  const first = accounts.find((account) => account.role === wanted.role) === wanted;
  const label = first ? roles[wanted.role] || wanted.label : wanted.label;
  const picker = page.locator('.role').getByRole('combobox');
  // Уже выбранный актёр (например, инженер по умолчанию): SDDS radio не шлёт повторный выбор.
  if ((await picker.inputValue()) === label) return;
  await picker.click();
  const target = page.getByRole('tree').getByText(label, { exact: true });
  await expect(target).toHaveCount(1);
  await target.click();
  await expect(picker).toHaveValue(label);
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem('cabinet-demo-actor')))
    .toBe(actorId);
  await expect(page.locator('.cab-tech-picker')).toHaveCount(0);
}
