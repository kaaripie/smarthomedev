import { expect } from '@playwright/test';
import { roles } from '../../frontend/src/domain.mjs';
import { createUsersObjectMethods } from '../../frontend/src/users_object/methods.mjs';

export async function selectDemoActor(page, actorId, items) {
  const accounts =
    items ?? (await createUsersObjectMethods({ read: () => ({}) }).listDemoAccounts()).items;
  const wanted = accounts.find((account) => account.actorId === actorId);
  expect(wanted, `Unknown demo actor: ${actorId}`).toBeDefined();
  const peers = accounts.filter((account) => account.role === wanted.role);
  const label = peers.length > 1 ? wanted.label : roles[wanted.role] || wanted.label;
  const picker = page.locator('.role').getByRole('combobox');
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
