// Группы устройств (спецификация 11.12.2026): создание, наследование комнаты, «Убрать из группы»,
// расформирование, группа как цель сценария и вид наладчика (группа – только папка).
import { test, expect } from '@playwright/test';
import { initialRegistryState } from '../../frontend/src/demo/initial-state.ts';
import { catalogV812 } from '../../frontend/src/template_editor/catalog.ts';
import { createGroup } from '../../frontend/src/template_editor/groups.ts';
import { pickSelect } from '../helpers/select.mjs';
import { selectDemoActor } from '../helpers/demo-actor.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const tree = (page) => page.getByRole('complementary', { name: 'Структура квартиры' });
const device = (page, name) => tree(page).getByRole('button', { name: new RegExp(name) });

async function newDraft(page) {
  await page.goto('/#/objects/o1/templates/t1');
  await button(page, 'Новая версия шаблона').click();
  await expect(page).toHaveURL(/#\/objects\/o1\/templates\/t3$/);
}

async function addGroup(page, name, room, members) {
  await button(tree(page), '＋ Группа').click();
  const modal = page.getByRole('dialog', { name: 'Добавить группу' });
  await expect(modal).toBeVisible();
  const save = button(modal, 'Сохранить');
  await expect(save).toBeDisabled();
  await modal.getByRole('textbox', { name: 'Название группы' }).fill(name);
  await pickSelect(modal, 'Комната группы', room);
  for (const [i, member] of members.entries()) {
    await pickSelect(modal, 'Устройство ' + (i + 1), member);
  }
  await expect(save).toBeEnabled();
  await save.click();
  await expect(modal).toHaveCount(0);
}

test('группы: создание из устройств разных комнат, наследование и блокировка комнаты', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await newDraft(page);
  // Инженер видит все комнаты, включая пустые.
  await expect(tree(page).getByRole('tab', { name: 'Без комнаты · 0' })).toBeVisible();
  const actions = tree(page).locator('.structure-actions');
  await expect(button(actions, '＋ Комната')).toBeVisible();
  const boxes = await actions
    .getByRole('button')
    .evaluateAll((list) => list.map((b) => Math.round(b.getBoundingClientRect().top)));
  expect(new Set(boxes).size, 'кнопки шапки структуры в одну строку').toBe(1);

  await addGroup(page, 'Свет', 'Гостиная', [
    'Верхний свет · S1 · Гостиная',
    'Ночник в холле · S2 · Холл',
  ]);
  const header = tree(page).getByRole('button', { name: 'Группа «Свет»' });
  await expect(header).toBeVisible();
  const card = page.getByTestId('group-card');
  await expect(card).toContainText('Свет');
  await expect(card.getByRole('combobox', { name: 'Комната', exact: true })).toHaveValue(
    'Гостиная',
  );
  const members = tree(page).getByRole('list', { name: 'Устройства группы «Свет»' });
  await expect(members.getByRole('button')).toHaveCount(2);
  await expect(members).toContainText('Ночник в холле');

  await members.getByRole('button', { name: /Ночник в холле/ }).click();
  const note = page.getByTestId('device-group');
  await expect(note).toContainText('Входит в группу «Свет»');
  const room = page.getByRole('combobox', { name: 'Комната', exact: true });
  await expect(room).toHaveValue('Гостиная');
  await expect(room).toBeDisabled();

  await button(note, 'Настройки группы').click();
  await pickSelect(card, 'Комната', 'Холл');
  await members.getByRole('button', { name: /Верхний свет/ }).click();
  await expect(page.getByRole('combobox', { name: 'Комната', exact: true })).toHaveValue('Холл');

  await expect(page.getByTestId('dirty-flag')).toHaveText('Есть несохранённые изменения');
  await button(page, 'Сохранить черновик').click();
  await expect(page.getByTestId('dirty-flag')).toHaveText('');
  await page.reload();
  await expect(tree(page).getByRole('button', { name: 'Группа «Свет»' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('группы: «Убрать из группы» расформировывает одиночную группу', async ({ page }) => {
  await newDraft(page);
  await addGroup(page, 'Свет', 'Гостиная', [
    'Верхний свет · S1 · Гостиная',
    'Ночник в холле · S2 · Холл',
  ]);
  const members = tree(page).getByRole('list', { name: 'Устройства группы «Свет»' });
  await members.getByRole('button', { name: /Ночник в холле/ }).click();
  await button(page.getByTestId('device-group'), 'Убрать из группы').click();
  await expect(page.getByRole('status').filter({ hasText: 'расформирована' })).toContainText(
    'В группе «Свет» осталось одно устройство, группа расформирована',
  );
  await expect(tree(page).getByRole('button', { name: 'Группа «Свет»' })).toHaveCount(0);
  await expect(page.getByTestId('device-group')).toHaveCount(0);
  // Комната остаётся групповой, но снова выбирается у самого устройства.
  const room = page.getByRole('combobox', { name: 'Комната', exact: true });
  await expect(room).toBeEnabled();
  await expect(room).toHaveValue('Гостиная');
});

test('группы: цель сценария и расформирование ломают публикацию до правки сценария', async ({
  page,
}) => {
  await newDraft(page);
  await addGroup(page, 'Свет', 'Гостиная', [
    'Верхний свет · S1 · Гостиная',
    'Подсветка ниши · S1 · Гостиная',
  ]);
  await page.getByRole('tab', { name: /^Сценарии/ }).click();
  await button(page, 'Добавить сценарий').click();
  const editor = page.getByRole('dialog');
  await editor.getByRole('textbox', { name: 'Название сценария' }).fill('Весь свет');
  await editor.getByRole('textbox', { name: 'Фраза условия' }).first().fill('включи весь свет');
  await button(editor, 'Добавить действие').click();
  await editor.getByRole('menuitem', { name: 'Группа устройств', exact: true }).click();
  await expect(editor.getByRole('combobox', { name: 'Группа устройств' })).toHaveValue(/^Свет/);
  await button(editor, 'Сохранить сценарий').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Весь свет').first()).toBeVisible();

  await page
    .getByRole('tab', { name: /^Устройства|^Структура/ })
    .first()
    .click();
  await tree(page).getByRole('button', { name: 'Группа «Свет»' }).click();
  await button(page.getByTestId('group-card'), 'Расформировать группу').click();
  const confirm = page.getByRole('dialog');
  await expect(confirm).toContainText('Расформировать группу «Свет»?');
  await button(confirm, 'ОК').click();
  await expect(tree(page).getByRole('button', { name: 'Группа «Свет»' })).toHaveCount(0);

  await button(page, 'Опубликовать').click();
  await expect(
    page.getByText('Группа устройств не найдена или расформирована').first(),
  ).toBeVisible();
});

test('группы: наладчик видит группу только папкой', async ({ page }) => {
  const state = initialRegistryState();
  const row = state.rows.find((r) => r.id === 'a3');
  const made = createGroup(
    catalogV812(),
    row.snapshot,
    { name: 'Свет', room: 'r1', members: ['S1~1', 'S2'] },
    'grp1',
  );
  expect(made.ok).toBe(true);
  row.snapshot = made.draft;
  await page.addInitScript((seed) => {
    const key = 'smarthome-sdds-registry-v1';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(seed));
  }, state);
  await page.goto('/');
  await selectDemoActor(page, 'w1');
  await page.goto('/#/objects/o1/apartments/a3');
  const card = page.getByRole('region', { name: 'Карточка наладки', exact: true });
  await card.getByRole('tab', { name: 'Устройства', exact: true }).click();
  const nav = card.getByRole('complementary', { name: 'Комнаты и устройства' });
  const folder = nav.getByRole('group', { name: 'Группа «Свет»' });
  await expect(folder).toBeVisible();
  // Заголовок папки – как в редакторе: название группы и подпись «Группа · N устройств».
  await expect(folder).toContainText('Свет');
  await expect(folder).toContainText('Группа · 2 устройства');
  await expect(folder).toContainText('Ночник в холле');
  // Пустые комнаты (и пустая «Без комнаты») наладчику не показываются.
  const rooms = nav.getByRole('tab');
  await expect(rooms).not.toHaveCount(0);
  await expect(nav.getByRole('tab', { name: /^Без комнаты/ })).toHaveCount(0);
  await expect(nav.getByRole('tab', { name: / · 0$/ })).toHaveCount(0);
  await expect(folder.getByRole('button', { name: /Настройк|Расформ|Убрать/ })).toHaveCount(0);
  await expect(card.getByText('Расформировать группу')).toHaveCount(0);
});
