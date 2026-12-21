import { expect, test } from '@playwright/test';
import { initialRegistryState } from '../../frontend/src/demo/initial-state.ts';
import { selectDemoActor } from '../helpers/demo-actor.mjs';

const stages = [
  'Подготовка',
  'Головные устройства',
  'Устройства',
  'Проверка комплекта',
  'Упаковка',
];
const saved = (page) => page.evaluate(() => localStorage.getItem('smarthome-sdds-registry-v1'));
for (const [number, fixture] of [
  ['101', null],
  ['102', 'snapshot'],
  ['401', 'readySnapshot'],
]) {
  test(
    'Администратор: только шапка и одна строка без шаблона или при пустом составе ' + number,
    async ({ page }) => {
      if (fixture) {
        const state = initialRegistryState();
        state.rows.find((row) => row.number === number)[fixture].positions = [];
        await page.addInitScript((seed) => {
          const key = 'smarthome-sdds-registry-v1';
          if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(seed));
        }, state);
      }
      await page.goto('/');
      await selectDemoActor(page, 'admin');
      await page.getByRole('tab', { name: /^Все \(/ }).click();
      await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(number);
      const before = await saved(page);
      await page.getByRole('button', { name: 'Открыть', exact: true }).click();
      const panel = page.getByRole('region', { name: 'Квартира ' + number, exact: true });
      await expect(
        panel.getByRole('heading', { name: 'Квартира ' + number, exact: true }),
      ).toBeVisible();
      const body = panel.locator('.panel-heading ~ *');
      // Без шаблона (101) – «Шаблон не назначен» и, с 18.12, назначение шаблона администратором;
      // назначенный шаблон без состава – пустой снимок.
      await expect(body).toHaveText([
        fixture
          ? 'В снимке шаблона нет состава устройств. Начало сборки недоступно'
          : /^Шаблон не назначен.*Назначить шаблон$/,
      ]);
      await expect(body).toBeVisible();
      await expect(panel.getByRole('tab')).toHaveCount(0);
      await expect(body.locator('button, input')).toHaveCount(fixture ? 0 : 1);
      if (!fixture)
        await expect(body.getByRole('button', { name: 'Назначить шаблон' })).toBeVisible();
      expect(await saved(page)).toBe(before);
    },
  );
}
for (const [role, id, foreign] of [
  ['Инженер', 'a2', true],
  ['Администратор', 'a3', true],
  ['РП интегратора', 'a4', true],
  ['Наладчик', 'a4', true],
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
    // Р-138: стороне застройщика – ещё шаг «Проверка монтажа».
    const install = ['Администратор', 'Менеджер застройщика'].includes(role) ? 1 : 0;
    await expect(tabs.getByRole('tab')).toHaveCount(stages.length + install);
    const before = await saved(page);
    for (const name of stages) {
      await tabs.getByRole('tab', { name, exact: true }).click();
      await expect(card.getByRole('tabpanel')).toHaveAccessibleName(name);
      if (name === 'Устройства') {
        await expect(
          card.getByRole('complementary', { name: 'Комнаты и устройства' }),
        ).toBeVisible();
        const position = card.locator('.installer-position');
        await expect(position).toContainText(id === 'a4' ? 'S1 · Люстра' : 'S1 · Верхний свет');
        await expect(position).toContainText('1. Подключение физического устройства');
        await expect(position).toContainText('2. Применение настроек');
        // S/N показывается в блоке подключения только для назначенного экземпляра.
        if (id === 'a2') {
          await expect(position).toContainText('Не назначен');
          await expect(position).not.toContainText('S/N:');
        } else {
          const serial = { a3: 'LAB-201-002', a4: 'LAB-202-004', a7: 'LAB-401-002' }[id];
          await expect(position).toContainText('S/N: ' + serial);
        }
      }
      if (foreign) {
        // Карточка целиком: рабочие кнопки чужой роли не скрыты, а недоступны.
        const work = card.getByRole('button', {
          name: /^(Начать работу|Взять квартиру себе|Запустить поиск|Заменить устройство|Сформировать PDF)$/,
        });
        for (const item of await work.all()) await expect(item).toBeDisabled();
      }
    }
    expect(await saved(page)).toBe(before);
  });
}
