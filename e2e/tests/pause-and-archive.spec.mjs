import { test, expect } from '@playwright/test';
import { freshCabinetState } from '../../frontend/src/demo/initial-state.ts';
import { selectDemoActor } from '../helpers/demo-actor.mjs';

test('Р-129: долгая пауза остаётся «Приостановлен», отдельного статуса и фильтра «долго» нет', async ({
  page,
}) => {
  // Сохранённая до Р-129 запись K4d читается как обычная пауза с той же причиной.
  const state = freshCabinetState();
  state.rows.find((r) => r.id === 'a8').kitStatus = 'K4d';
  await page.clock.setFixedTime(new Date('2026-03-12T08:00:00Z'));
  await page.addInitScript((seed) => {
    const key = 'smarthome-sdds-registry-v1';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(seed));
  }, state);
  await page.goto('/');
  await selectDemoActor(page, 'rp');
  await page.getByRole('combobox', { name: 'Статус комплекта', exact: true }).click();
  await expect(page.getByRole('treeitem', { name: 'Приостановлен', exact: true })).toBeVisible();
  await expect(page.getByRole('treeitem', { name: /долго/ })).toHaveCount(0);
  const shots = process.env.NOK4D_SHOTS_DIR;
  if (shots)
    await page.screenshot({ path: `${shots}/registry-rp-status-filter.png`, fullPage: true });
  await page.getByRole('treeitem', { name: 'Приостановлен', exact: true }).click();
  for (const number of ['202', '402'])
    await expect(
      page.getByRole('checkbox', { name: 'Выбрать квартиру ' + number, exact: true }),
    ).toBeVisible();
  await expect(page.getByText(/долго/)).toHaveCount(0);
  // Старая K4d не сбрасывает демо: квартира 402 читается как обычная пауза.
  await expect(page.getByText('Демоданные устарели и сброшены')).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/registry-rp-pause.png`, fullPage: true });
});

test('Архивирование занятого шаблона сохраняет карточку и скрывает шаблон из назначения', async ({
  page,
}) => {
  await page.goto('/#/objects/o1/templates');
  const family = page.getByRole('region', { name: 'Шаблон Однокомнатная', exact: true });
  await family.getByRole('button', { name: 'Архивировать', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Архивировать шаблон' })
    .getByRole('button', { name: 'Архивировать', exact: true })
    .click();
  await expect(family.getByText('Архивный', { exact: true })).toBeVisible();
  await expect(page.locator('.templates-family').last()).toHaveAccessibleName(
    'Шаблон Однокомнатная',
  );
  await page.goto('/#/objects/o1/apartments');
  const pick = page.getByRole('checkbox', { name: 'Выбрать квартиру 101', exact: true });
  await pick.focus();
  await pick.press('Space');
  await page.getByRole('button', { name: 'Назначить шаблон', exact: true }).click();
  await page.getByRole('combobox', { name: 'Новое значение', exact: true }).click();
  await expect(page.getByRole('treeitem', { name: /Двухкомнатная/ })).toBeVisible();
  await expect(page.getByRole('treeitem', { name: /Однокомнатная/ })).toHaveCount(0);
  await page.goto('/#/objects/o1/apartments/a2');
  await expect(
    page.getByRole('region', { name: 'Карточка наладки', exact: true }).getByRole('tab'),
  ).toHaveCount(5);
  await selectDemoActor(page, 'admin');
  await page.goto('/#/objects/o1/templates');
  await expect(family.getByText('Архивный', { exact: true })).toBeVisible();
  await expect(family.getByRole('button', { name: 'Архивировать', exact: true })).toHaveCount(0);
});
