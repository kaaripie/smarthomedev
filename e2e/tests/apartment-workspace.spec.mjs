import { expect, test } from '@playwright/test';

const stages = [
  'Подготовка',
  'Головные устройства',
  'Устройства',
  'Проверка комплекта',
  'Упаковка',
];
const saved = (page) => page.evaluate(() => localStorage.getItem('smarthome-sdds-registry-v1'));
for (const [role, id, foreign] of [
  ['Инженер', 'a2', true],
  ['Администратор', 'a3', true],
  ['РП интегратора', 'a4', true],
  ['Наладчик', 'a4', true],
  ['РП застройщика', 'a7', true],
  ['Менеджер застройщика', 'a7', true],
  ['Наладчик', 'a3', false],
]) {
  test('Одинаковые этапы и состав без побочных записей: ' + role + ' / ' + id, async ({ page }) => {
    await page.goto('/');
    await page.locator('.role').getByRole('combobox').click();
    await page.getByRole('tree').getByText(role, { exact: true }).click();
    await page.goto('/#/objects/o1/apartments/' + id);
    const card = page.getByRole('region', { name: 'Карточка наладки', exact: true });
    const tabs = card.getByRole('tablist', { name: 'Этапы наладки' });
    await expect(tabs.getByRole('tab')).toHaveCount(stages.length);
    const before = await saved(page);
    for (const name of stages) {
      await tabs.getByRole('tab', { name, exact: true }).click();
      await expect(card.getByRole('tabpanel')).toHaveAccessibleName(name);
      if (name === 'Устройства') {
        await expect(
          card.getByRole('complementary', { name: 'Комнаты и устройства' }),
        ).toBeVisible();
        await expect(card.locator('.installer-position')).toContainText('S/N:');
        await expect(card.locator('.installer-position')).toContainText('MAC:');
      }
      if (foreign) {
        await expect(
          card.getByRole('button', {
            name: /^(Начать работу|Взять квартиру себе|Запустить поиск|Заменить устройство|Сформировать PDF)$/,
          }),
        ).toHaveCount(0);
      }
    }
    expect(await saved(page)).toBe(before);
  });
}
