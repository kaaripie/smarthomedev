import { test, expect } from '@playwright/test';
import { freshCabinetState } from '../../frontend/src/demo/initial-state.ts';
import { devicePairingDemoState } from '../../frontend/src/demo/device-pairing-demo.ts';
import { settledDrawer } from '../helpers/drawer.mjs';
import { selectDemoActor } from '../helpers/demo-actor.mjs';
import { pickSelect } from '../helpers/select.mjs';

// Бейджи статуса комплекта и отгрузки: одна таблица цветов (kitViews) и один размер — основной
// бейдж таблиц, 24 px. Маркер устройства наладчика: три состояния из модели.
const KEY = 'smarthome-sdds-registry-v1';
const shots = process.env.BADGES_SHOTS_DIR;
const shot = async (page, name) => {
  await page.screenshot({ path: `test-results/${name}`, fullPage: true });
  if (shots) await page.screenshot({ path: `${shots}/${name}`, fullPage: true });
};
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function seed(page, state) {
  await page.addInitScript(
    ({ key, value }) => {
      if (window === window.top && !sessionStorage.getItem('badges-seeded')) {
        localStorage.setItem(key, JSON.stringify(value));
        sessionStorage.setItem('badges-seeded', '1');
      }
    },
    { key: KEY, value: state },
  );
}

/** Демо: 402 стоит на паузе дольше срока («Приостановлен – долго»), остальное — исходное демо. */
function withLongPause() {
  const state = freshCabinetState();
  state.rows.find((item) => item.id === 'a8').kitStatus = 'K4d';
  return state;
}

async function openApartment(page, actorId, number) {
  await selectDemoActor(page, actorId);
  const all = page.getByRole('tab', { name: /^Все \(/ });
  if (await all.count()) await all.click();
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill(number);
  await expect(button(page, 'Открыть')).toHaveCount(1);
  await button(page, 'Открыть').click();
  const dialog = await settledDrawer(page);
  await expect(
    dialog.getByRole('heading', { name: 'Квартира ' + number, exact: true }),
  ).toBeVisible();
  return dialog;
}

/** Цвета групп: зелёный — итог, серый — не начат, синий — в работе, оранжевый — пауза/доработка/сервис. */
const GROUPS = {
  'Не готов к сборке': 'default',
  'Не начат': 'default',
  'В работе': 'info',
  Приостановлен: 'warning',
  'Приостановлен – долго': 'warning',
  Собран: 'positive',
  'Нужна доработка': 'warning',
  Доработка: 'warning',
  'Доработка · пауза': 'warning',
  Сервис: 'warning',
  'Не отгружен': 'default',
  'У застройщика': 'info',
  'У жителя': 'positive',
};
const BACKGROUND = {
  default: '--surface-transparent-secondary',
  info: '--surface-transparent-info',
  warning: '--surface-transparent-warning',
  positive: '--surface-transparent-positive',
};

/** Бейджи статусов всех строк реестра (вкладка «Все»): текст, вид, фактическая заливка, высота. */
async function registryBadges(page) {
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill('');
  await page.getByRole('tab', { name: /^Все \(/ }).click();
  const table = page.getByRole('table').first();
  await expect(table.getByRole('row')).toHaveCount(13);
  return table.getByRole('row').evaluateAll((list, BACKGROUND) => {
    const token = (name) => {
      const probe = document.createElement('div');
      probe.style.backgroundColor = `var(${name})`;
      document.body.append(probe);
      const value = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return value;
    };
    const backgrounds = Object.fromEntries(
      Object.entries(BACKGROUND).map(([view, name]) => [token(name), view]),
    );
    return list
      .map((row) =>
        [...row.querySelectorAll('[data-status-badge]')].map((badge) => ({
          text: badge.textContent,
          view: badge.dataset.view,
          painted: backgrounds[getComputedStyle(badge).backgroundColor] || 'unknown',
          height: Math.round(badge.getBoundingClientRect().height),
        })),
      )
      .filter((badges) => badges.length);
  }, BACKGROUND);
}

async function closeCard(dialog) {
  await button(dialog, 'Вернуться в реестр').click();
  await expect(dialog).toHaveCount(0);
}

test('Реестр: все бейджи статусов в строке одного размера (24 px) и цвета по группам', async ({
  page,
}) => {
  test.setTimeout(90000);
  await seed(page, withLongPause());
  await page.goto('/');
  await expect(button(page, 'Обновить данные')).toBeEnabled();
  const seen = new Set();
  const check = async () => {
    const rows = await registryBadges(page);
    expect(rows).toHaveLength(12);
    for (const badges of rows) {
      expect(new Set(badges.map((badge) => badge.height))).toEqual(new Set([24]));
      for (const badge of badges) {
        seen.add(badge.text);
        expect(badge.view, badge.text).toBe(GROUPS[badge.text]);
        expect(badge.painted, badge.text).toBe(GROUPS[badge.text]);
      }
    }
  };

  // Исходное демо: все этапы, «Сервис» (303, 501) и «Собран» + «Нужна доработка» (502).
  await check();
  await shot(page, 'registry-all-statuses.png');
  let dialog = await openApartment(page, 'w2', '502');
  await expect(dialog.getByRole('heading', { name: 'Доработка · назначена' })).toBeVisible();
  const card = dialog.getByRole('group', { name: 'Статус комплекта' });
  await expect(card).toHaveText('Собран' + 'Нужна доработка');
  const heights = () =>
    dialog
      .locator('.installer-status [data-status-badge]')
      .evaluateAll((list) => list.map((node) => Math.round(node.getBoundingClientRect().height)));
  expect(await heights()).toEqual([24, 24, 24]);
  await shot(page, 'card-rework-assigned.png');

  // Наладчик начинает доработку: один бейдж «Доработка» (оранжевый, Р-112).
  await button(dialog, 'Начать доработку').click();
  const rework = dialog.getByRole('region', { name: 'Доработка' });
  await expect(rework.getByRole('heading', { name: 'Доработка · в работе' })).toBeVisible();
  await expect(card).toHaveText('Доработка');
  await closeCard(dialog);
  await check();
  await shot(page, 'registry-rework-active.png');

  // Пауза доработки: «Доработка · пауза» в карточке, заголовке блока и реестре.
  dialog = await openApartment(page, 'w2', '502');
  await pickSelect(rework, 'Причина паузы', 'Нет оборудования');
  await button(rework, 'Приостановить доработку').click();
  await expect(rework.getByRole('heading', { name: 'Доработка · пауза' })).toBeVisible();
  await expect(card).toHaveText('Доработка · пауза');
  expect(await heights()).toEqual([24, 24]);
  await shot(page, 'card-rework-paused.png');
  await closeCard(dialog);
  await check();
  await shot(page, 'registry-rework-paused.png');

  // Вместе — все виды статусов комплекта и отгрузки.
  expect([...seen].sort()).toEqual(Object.keys(GROUPS).sort());
});

test('Наладчик: маркер устройства — не назначен, назначен, проверен', async ({ page }) => {
  await seed(page, devicePairingDemoState(10));
  await page.goto('/');
  await expect(button(page, 'Обновить данные')).toBeEnabled();
  await selectDemoActor(page, 'w1');
  await page.getByRole('textbox', { name: 'Поиск квартир', exact: true }).fill('201');
  await button(page, 'Открыть').click();
  const dialog = await settledDrawer(page);
  const tree = dialog.getByRole('complementary', { name: 'Комнаты и устройства' });
  await tree.getByRole('button', { name: /^S2 · / }).click();
  const card = dialog.getByRole('region', { name: 'Позиция S2', exact: true });
  await button(card, 'Запустить поиск').click();
  await button(card, 'Эмулировать нахождение устройства').click();
  await expect(card.getByRole('group', { name: 'Найденное устройство' })).toBeVisible();

  const marker = (code) =>
    tree
      .getByRole('button', { name: new RegExp(`^${code} · `) })
      .first()
      .getByRole('img');
  await expect(marker('H1')).toHaveAccessibleName('Статус: Проверено');
  await expect(marker('S2')).toHaveAccessibleName('Статус: Назначено');
  await expect(marker('Ws1')).toHaveAccessibleName('Статус: Не назначено');
  await expect(tree.getByRole('button', { name: /^S2 · / })).toHaveAccessibleName(/· Назначено$/);
  const paint = (code) =>
    marker(code).evaluate((node) => {
      const token = (name) => {
        const probe = document.createElement('div');
        probe.style.color = `var(${name})`;
        document.body.append(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return value;
      };
      const style = getComputedStyle(node);
      const positive = token('--text-positive');
      return {
        ring: style.borderTopColor === positive,
        fill: style.backgroundColor === positive,
        grey: style.backgroundColor === token('--surface-solid-tertiary'),
        size: Math.round(node.getBoundingClientRect().width),
      };
    });
  expect(await paint('Ws1')).toEqual({ ring: false, fill: false, grey: true, size: 10 });
  expect(await paint('S2')).toEqual({ ring: true, fill: false, grey: false, size: 10 });
  expect(await paint('H1')).toEqual({ ring: true, fill: true, grey: false, size: 10 });
  await shot(page, 'installer-tree-markers.png');

  // Кодовые ярлыки (S1, S2, Ws1): transparent, без чёрной сплошной заливки.
  const label = (code) =>
    tree
      .getByRole('button', { name: new RegExp(`^${code} · `) })
      .first()
      .locator('.structure-code')
      .evaluate((node) => {
        const alpha = (color) => {
          const parts = color.match(/[\d.]+/g).map(Number);
          return parts.length === 4 ? parts[3] : 1;
        };
        const style = getComputedStyle(node);
        return { text: node.textContent, translucent: alpha(style.backgroundColor) < 0.5 };
      });
  for (const code of ['H1', 'S1', 'S2', 'Ws1']) {
    expect(await label(code)).toEqual({ text: code, translucent: true });
  }
  await shot(page, 'code-labels-installer.png');
});
