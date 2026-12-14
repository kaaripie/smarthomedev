import test from 'node:test';
import assert from 'node:assert/strict';
import {
  familyOptions,
  registryOrder,
  templateCell,
  pickedOption,
  attentionReasons,
  filterRegistryRows,
  normalizeSearch,
  templateStateOf,
  templateStates,
} from './registry-view.ts';

const rows = [
  { id: 'a', number: '001', kitKey: 'design', templateLabel: 'Не назначен' },
  {
    id: 'b',
    number: '002',
    tpl: 't1',
    version: 2,
    templateLabel: 'Однокомнатная',
    kitKey: 'pause',
    worker: 'w1',
    workerLabel: 'Артём Иванов',
    needsReassignment: true,
  },
  {
    id: 'c',
    number: '003',
    tpl: 't1',
    version: 2,
    templateLabel: 'Однокомнатная',
    kitKey: 'packed',
    rework: true,
    finalChecks: { results: { failures: { wifi: { detail: 'Колонка не видит сеть' } } } },
  },
  {
    id: 'd',
    number: '004',
    tpl: 't1',
    version: 2,
    templateLabel: 'Однокомнатная',
    kitKey: 'packed',
    resident: true,
  },
];
const ids = (options) => filterRegistryRows(rows, options).map((row) => row.id);

test('registry states: exact seven labels, supported state precedence', () => {
  assert.equal(Object.keys(templateStates).length, 7);
  assert.equal(templateStates.frozen, 'Зафиксирован у жителя');
  assert.equal(templateStateOf(rows[0]).key, 'none');
  assert.equal(templateStateOf(rows[1]).key, 'applied');
  assert.equal(templateStateOf(rows[3]).key, 'frozen');
  assert.equal(templateStateOf({ ...rows[3], tpl: null }).key, 'none');
  assert.equal(templateStateOf({ ...rows[3], templateLabel: 'Не назначен' }).key, 'none');
});

test('registry filters: independent kit, service and template states', () => {
  assert.deepEqual(ids({ status: 'service' }), ['c']);
  assert.deepEqual(ids({ status: 'packed' }), ['c', 'd']);
  assert.deepEqual(ids({ templateState: 'frozen' }), ['d']);
  assert.deepEqual(ids({ templateState: 'none' }), ['a']);
  assert.deepEqual(ids({ status: 'service', templateState: 'frozen' }), []);
  assert.deepEqual(ids({ templateState: 'decision' }), []);
});

test('registry attention: safe pause and failed checks without problem text', () => {
  assert.deepEqual(ids({ status: 'attention' }), ['b', 'c']);
  assert.equal(
    attentionReasons({ workflow: { failures: { wifi: { detail: 'Нет сети' } } } }).length,
    1,
  );
  // Причины — только настоящие провалы этапов; устаревшее текстовое поле problem не учитывается.
  assert.deepEqual(attentionReasons({ problem: 'Старый текст' }), []);
  assert.deepEqual(
    attentionReasons({
      deviceFailures: { 'S1~2': { observed: 'Торшер не выключается' }, M1: { observed: '' } },
      finalChecks: { results: { failures: { wifi: { detail: 'Колонка не видит сеть' } } } },
    }),
    [
      'Не пройдена проверка S1 · канал 2: Торшер не выключается',
      'Не пройдена проверка M1: Нет описания',
      'Не пройдена проверка комплекта wifi: Колонка не видит сеть',
    ],
  );
  // Готовые серверные причины DTO имеют приоритет над расчётом по проекции строки.
  const dto = { id: 'x', number: '9', attentionReasons: ['Не пройдена проверка S1: нет ответа'] };
  assert.deepEqual(
    filterRegistryRows([dto], { status: 'attention' }).map((row) => row.id),
    ['x'],
  );
});

test('family includes old versions and scoped rows; search indexes visible location and service', () => {
  const templates = [{ id: 'current', name: 'Альфа', family: 'f', version: 2 }];
  const data = [
    {
      id: 'old',
      number: ' 02 ',
      floor: 1,
      extra: 'Угловая',
      tpl: 'old',
      version: 1,
      templateFamily: 'f',
      templateLabel: 'Альфа',
      serviceLabel: 'SRV-42 · В работе',
    },
    { id: 'new', number: '10', tpl: 'current', version: 2, templateLabel: 'Альфа' },
  ];
  assert.deepEqual(familyOptions(data, templates), [{ value: 'f', label: 'Альфа' }]);
  assert.deepEqual(filterRegistryRows(data, { tpl: 'f', templates }), data);
  for (const query of ['этаж 1', 'Угловая', 'srv-42'])
    assert.deepEqual(
      filterRegistryRows(data, { query, serviceTab: true }).map((r) => r.id),
      ['old'],
    );
  assert.ok(registryOrder(data[0], data[1]) < 0);
  assert.equal(
    templateCell({
      ...data[0],
      templateState: { key: 'replacement' },
      changeWork: { target: { name: 'Бета', version: 2 } },
    }).version,
    'v1 → v2',
  );
});

test('registry search: yo/e, punctuation, Unicode spaces and visible template state', () => {
  assert.equal(normalizeSearch('  АРТЁМ,  Иванов! '), 'артем иванов');
  assert.deepEqual(ids({ query: 'Артем — Иванов' }), ['b']);
  assert.deepEqual(ids({ query: 'зафиксирован у жителя' }), ['d']);
  assert.deepEqual(ids({ query: '001' }), ['a']);
  assert.deepEqual(ids({ query: '\u00a0' }), ['a', 'b', 'c', 'd']);
});

test('registry filters: intersections, unassigned worker and no mutation', () => {
  const before = structuredClone(rows);
  assert.deepEqual(ids({ tpl: 't1', worker: 'w1', templateState: 'applied' }), ['b']);
  assert.deepEqual(ids({ tpl: 'none', worker: 'none' }), ['a']);
  assert.deepEqual(ids({ query: 'нет совпадений' }), []);
  assert.deepEqual(rows, before);
});

test('pickedOption: повторный клик SDDS ("") и чужие значения не меняют фильтр', () => {
  const options = [
    { value: 'all', label: 'Все статусы комплекта' },
    { value: 'packed', label: 'Собран' },
    { value: 'service', label: 'Сервис и доработки' },
  ];
  const item = { value: 'all', label: 'Все статусы комплекта' };
  assert.equal(pickedOption(['packed', options[1]], options), 'packed');
  assert.equal(pickedOption(['all', item], options), 'all');
  // SDDS useCheckedState: выбранный пункт кликнут повторно → handleChange('', item).
  assert.equal(pickedOption(['', item], options), undefined);
  assert.equal(pickedOption(['attention'], options), undefined);
  assert.equal(pickedOption([undefined, item], options), undefined);
  assert.equal(pickedOption([], options), undefined);
});
