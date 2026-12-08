// Синтетическая матрица валидации и нормализации сценариев (public-safe).
// Каталог, позиции, комнаты и тексты — оригинальные учебные данные этого файла; эталонные
// (golden) данные и рабочие каталоги не используются. Ожидания заданы таблицами правил
// v8.12 (тексты ошибок — из texts.mjs), а не снимками вывода реализации.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDeviceCatalog } from './catalog.mjs';
import { createScenarioModel } from './model.mjs';
import { MODE, SCENARIO_ERRORS as E } from './texts.mjs';

// ---------- Синтетический каталог ----------
const CATALOG = {
  deviceTypes: [
    { id: 'Hd', kind: 'head' },
    { id: 'Sw', kind: 'device', behavior: 'switch' },
    { id: 'Rl', kind: 'device', behavior: 'relay' },
    { id: 'Mt', kind: 'device', behavior: 'motion' },
    { id: 'Lk', kind: 'device', behavior: 'leak' },
    { id: 'Dr', kind: 'device', behavior: 'door' },
    { id: 'Cl', kind: 'device', behavior: 'climate' },
    { id: 'Bt', kind: 'device', behavior: 'button' },
  ],
  models: [
    { id: 'spk-a', typeId: 'Hd', headKind: 'speaker' },
    { id: 'hub-b', typeId: 'Hd', headKind: 'hub' },
    { id: 'old-c', typeId: 'Hd', headKind: 'speaker', status: 'disabled' },
    { id: 'sw-1', typeId: 'Sw' },
    { id: 'sw-2', typeId: 'Sw', logicalDevices: [{ label: 'Левая' }, { label: 'Правая' }] },
    {
      id: 'sw-3',
      typeId: 'Sw',
      logicalDevices: [{ label: 'Первая' }, { label: 'Вторая' }, { label: 'Третья' }],
    },
    { id: 'rl-1', typeId: 'Rl' },
    { id: 'mt-1', typeId: 'Mt' },
    { id: 'lk-1', typeId: 'Lk' },
    { id: 'dr-1', typeId: 'Dr' },
    { id: 'cl-1', typeId: 'Cl' },
    { id: 'bt-1', typeId: 'Bt' },
  ],
};
const m = createScenarioModel(createDeviceCatalog(CATALOG));

const pos = (code, type, model, parent = 'H1', room = 'r1') => ({
  code,
  type,
  model,
  parent,
  room,
  name: 'Прибор ' + code,
});
function project({ speaker = true, scenarios = [] } = {}) {
  return {
    rooms: [
      { id: 'r1', name: 'Гостиная' },
      { id: 'r2', name: 'Кухня' },
    ],
    positions: [
      pos('H1', speaker ? 'head-spk-a' : 'head-hub-b', speaker ? 'spk-a' : 'hub-b', ''),
      pos('H2', 'head-hub-b', 'hub-b', '', 'r2'),
      // Снятая с производства модель головы: не тип позиции (категория пустая).
      ...(speaker ? [pos('H3', 'head-old-c', 'old-c', '')] : []),
      pos('L1', 'Sw', 'sw-1'),
      pos('L2', 'Sw', 'sw-2'),
      pos('L3', 'Sw', 'sw-3', 'H1', 'r2'),
      pos('R1', 'Rl', 'rl-1'),
      pos('M1', 'Mt', 'mt-1'),
      pos('W1', 'Lk', 'lk-1'),
      pos('D1', 'Dr', 'dr-1'),
      pos('C1', 'Cl', 'cl-1'),
      pos('B1', 'Bt', 'bt-1'),
      pos('M2', 'Mt', 'mt-1', 'H2', 'r2'),
      pos('L9', 'Sw', 'sw-1', 'H2', 'r2'),
    ],
    scenarios,
  };
}
const T = project();
const ON = { kind: 'device', device: 'L1', command: 'on', channel: 1 };
const PHRASE = { kind: 'phrase', text: 'учебная фраза' };
const sc = (extra = {}) => ({
  id: 'x1',
  name: 'Учебный',
  conditions: [PHRASE],
  actions: [ON],
  ...extra,
});
const errors = (raw, t = T) => m.scenarioErrors(raw, t);
const chars = (n) => 'ж'.repeat(n);
const label = (v) => JSON.stringify(v);

// ---------- Таблицы правил v8.12 ----------
// Ожидаемое свойство события и допустимые значения по поведению прибора.
const SENSOR_RULES = {
  L1: { property: 'state', values: ['on', 'off'], channels: 1 },
  L2: { property: 'state', values: ['on', 'off'], channels: 2 },
  L3: { property: 'state', values: ['on', 'off'], channels: 3 },
  R1: { property: 'state', values: ['on', 'off'], channels: 1 },
  M1: { property: 'motion', values: ['detected', 'clear'], channels: 1 },
  W1: { property: 'leak', values: ['detected', 'clear'], channels: 1 },
  D1: { property: 'door', values: ['detected', 'clear'], channels: 1 },
  // Климат: при чужом свойстве v8.12 проверяет значение как у датчиков (detected/clear).
  C1: { property: 'temperature', numeric: true, values: ['detected', 'clear'], channels: 1 },
};
const ACTUATORS = { L1: 1, L2: 2, L3: 3, R1: 1 };
const NUMERIC = (v) => v.trim() !== '' && Number.isFinite(Number(v));

// ---------- A. Условия устройств: прибор × свойство × значение × оператор ----------
const PROPERTIES = ['state', 'motion', 'leak', 'door', 'temperature', ''];
const VALUES = ['on', 'off', 'detected', 'clear', '25', '-3.5', 'тепло', ''];
const OPERATORS = ['eq', 'gt', 'ne'];
for (const [device, rule] of Object.entries(SENSOR_RULES))
  for (const property of PROPERTIES)
    for (const value of VALUES)
      for (const operator of OPERATORS) {
        const expected = [];
        if (property !== rule.property) expected.push(E.eventChannel(device));
        if (property === 'temperature') {
          if (!['eq', 'gt', 'lt'].includes(operator) || !NUMERIC(value))
            expected.push(E.temperature);
        } else if (operator !== 'eq' || !(rule.values || []).includes(value))
          expected.push(E.badEvent(device));
        test(`условие ${device}: ${label(property)} ${operator} ${label(value)}`, () => {
          const raw = sc({ conditions: [{ kind: 'device', device, property, operator, value }] });
          assert.deepEqual(errors(raw), expected);
        });
      }

// ---------- B. Каналы условий ----------
for (const [device, rule] of Object.entries(SENSOR_RULES))
  for (const channel of [undefined, 0, 1, 2, 3, 4, -1, 1.5]) {
    // Number(channel || 1): отсутствующий и нулевой канал нормализуются в 1.
    const n = Number(channel || 1);
    const valid = Number.isInteger(n) && n >= 1 && n <= rule.channels;
    const event = {
      kind: 'device',
      device,
      property: rule.property,
      operator: rule.numeric ? 'gt' : 'eq',
      value: rule.numeric ? '20' : rule.values[0],
      channel,
    };
    test(`канал условия ${device}: ${label(channel)}`, () => {
      assert.deepEqual(errors(sc({ conditions: [event] })), valid ? [] : [E.eventChannel(device)]);
    });
  }

// ---------- C. Условия по неподходящим приборам ----------
for (const device of ['H1', 'H2', 'H3', 'B1', 'ZZ', ''])
  for (const property of ['state', 'motion'])
    test(`неподходящий прибор условия ${label(device)} (${property})`, () => {
      const raw = sc({
        conditions: [{ kind: 'device', device, property, operator: 'eq', value: 'on' }],
      });
      // Проверка одной головы учитывает любую существующую позицию: головы H2/H3 — свои.
      const foreignHead = ['H2', 'H3'].includes(device);
      assert.deepEqual(errors(raw), [E.badSensor(device), ...(foreignHead ? [E.oneHead] : [])]);
    });

// ---------- D. Действия устройств: прибор × команда × канал ----------
for (const device of ['L1', 'L2', 'L3', 'R1', 'M1', 'C1', 'H1', 'B1', 'ZZ', ''])
  for (const command of ['on', 'off', 'toggle', ''])
    for (const channel of [undefined, 1, 2, 3, 4]) {
      const n = Number(channel || 1);
      const ok = device in ACTUATORS && ['on', 'off'].includes(command) && n <= ACTUATORS[device];
      test(`действие ${label(device)} ${label(command)} канал ${label(channel)}`, () => {
        const raw = sc({ actions: [{ kind: 'device', device, command, channel }] });
        assert.deepEqual(errors(raw), ok ? [] : [E.deviceAction(device)]);
      });
    }

// ---------- E. Задержки: размещение (все последовательности до 5 шагов) ----------
function sequences(n) {
  if (!n) return [[]];
  return sequences(n - 1).flatMap((s) => [
    [...s, 'A'],
    [...s, 'W'],
  ]);
}
for (let len = 1; len <= 5; len++)
  for (const seq of sequences(len)) {
    const actions = seq.map((x) => (x === 'A' ? ON : { kind: 'delay', seconds: 5 }));
    const misplaced = seq.some(
      (x, i) => x === 'W' && (i === 0 || i === seq.length - 1 || seq[i - 1] === 'W'),
    );
    const expected = [];
    if (!seq.includes('A')) expected.push(E.noAction);
    if (misplaced) expected.push(E.delayPlace);
    test(`задержки: ${seq.join('')}`, () => {
      assert.deepEqual(errors(sc({ actions })), expected);
    });
  }

// ---------- F. Задержки: диапазон секунд ----------
for (const [seconds, ok] of [
  [1, true],
  [2, true],
  [86400, true],
  ['10', true],
  [0, false],
  [-1, false],
  [86401, false],
  [1.5, false],
  ['', false],
  [null, false],
  [undefined, false],
  ['пять', false],
  [Number.NaN, false],
  [1e9, false],
]) {
  test(`задержка ${label(seconds)} с`, () => {
    const raw = sc({ actions: [ON, { kind: 'delay', seconds }, ON] });
    assert.deepEqual(errors(raw), ok ? [] : [E.delayRange]);
  });
}

// ---------- G. Push / SMS ----------
for (const kind of ['push', 'sms'])
  for (const [text, ok] of [
    ['a', true],
    [chars(1000), true],
    ['  с пробелами  ', true],
    [' ' + chars(1000) + ' ', true],
    ['', false],
    ['   ', false],
    [chars(1001), false],
    [undefined, false],
  ])
    for (const withDevice of [false, true]) {
      const actions = [...(withDevice ? [ON] : []), { kind, text }];
      test(`${kind}: длина ${String(text ?? '').length}, с устройством=${withDevice}`, () => {
        const result = m.normalizeScenarioData(sc({ actions }), T);
        assert.equal(result.mode, MODE.CLOUD, 'push/sms делают сценарий облачным');
        assert.deepEqual(errors(sc({ actions })), ok ? [] : [E.messageText(kind)]);
      });
    }

// ---------- H. Колонка: режим × цель × текст × наличие колонок ----------
for (const speaker of [true, false])
  for (const mode of ['say', 'command', 'shout'])
    for (const target of ['all', 'H1', 'H2', 'L1', 'нет'])
      for (const text of ['', '   ', 'Добрый вечер', chars(1000), chars(1001)]) {
        const t = project({ speaker });
        const normalizedMode = mode === 'command' ? 'command' : 'say';
        const expected = [];
        if (!text.trim() || text.trim().length > 1000) expected.push(E.speakerText);
        if (target === 'all') {
          if (normalizedMode === 'command') expected.push(E.speakerCommandAll);
          if (!speaker) expected.push(E.noSpeakers);
        } else if (!(speaker && target === 'H1')) expected.push(E.speakerTarget);
        test(`колонка: колонки=${speaker} ${mode} → ${target}, текст ${text.length}`, () => {
          const raw = sc({ actions: [{ kind: 'speaker', mode, target, text }] });
          assert.equal(m.normalizeScenarioData(raw, t).actions[0].mode, normalizedMode);
          assert.deepEqual(errors(raw, t), expected);
        });
      }

// ---------- I. Статус и запуск сценария ----------
const OTHER = { id: 'y1', name: 'Другой', conditions: [PHRASE], actions: [ON] };
for (const kind of ['scenario_status', 'run_scenario'])
  for (const [scenarioId, exists] of [
    ['y1', true],
    ['x1', true],
    ['', false],
    ['zz', false],
    [undefined, false],
  ])
    for (const status of ['enabled', 'disabled', 'paused', undefined]) {
      const self = scenarioId === 'x1';
      const t = project({ scenarios: [OTHER, sc()] });
      const expected = [];
      if (!exists) expected.push(E.targetScenario);
      if (kind === 'run_scenario' && self) expected.push(E.cycle);
      test(`${kind} → ${label(scenarioId)} статус ${label(status)}`, () => {
        const raw = sc({ actions: [{ kind, scenarioId, status }] });
        const n = m.normalizeScenarioData(raw, t).actions[0];
        if (kind === 'scenario_status')
          assert.equal(n.status, status === 'disabled' ? 'disabled' : 'enabled');
        else assert.equal('status' in n, false);
        assert.deepEqual(errors(raw, t), expected);
      });
    }

// ---------- J. Циклы запуска (ветвление графа) ----------
const run = (id) => ({ kind: 'run_scenario', scenarioId: id });
const node = (id, ...targets) => ({
  id,
  name: 'Сценарий ' + id,
  conditions: [PHRASE],
  actions: [ON, ...targets.map(run)],
});
const GRAPHS = [
  { name: 'линия a→b→c', nodes: [node('a', 'b'), node('b', 'c'), node('c')], cyclic: [] },
  { name: 'самозапуск a→a', nodes: [node('a', 'a')], cyclic: ['a'] },
  { name: 'пара a⇄b', nodes: [node('a', 'b'), node('b', 'a')], cyclic: ['a', 'b'] },
  {
    name: 'треугольник a→b→c→a',
    nodes: [node('a', 'b'), node('b', 'c'), node('c', 'a')],
    cyclic: ['a', 'b', 'c'],
  },
  {
    name: 'ромб a→b,c→d',
    nodes: [node('a', 'b', 'c'), node('b', 'd'), node('c', 'd'), node('d')],
    cyclic: [],
  },
  {
    name: 'хвост к циклу a→b⇄c',
    nodes: [node('a', 'b'), node('b', 'c'), node('c', 'b')],
    cyclic: ['a', 'b', 'c'],
  },
  {
    name: 'ветвь с циклом a→b, a→c→c',
    nodes: [node('a', 'b', 'c'), node('b'), node('c', 'c')],
    cyclic: ['a', 'c'],
  },
  { name: 'ссылка на отсутствующий a→z', nodes: [node('a', 'z')], cyclic: [] },
];
for (const g of GRAPHS) {
  const t = project({ scenarios: g.nodes });
  for (const n of g.nodes)
    test(`цикл: ${g.name}, сценарий ${n.id}`, () => {
      assert.equal(m.scenarioRunCycle(m.normalizeScenarioData(n, t), t), g.cyclic.includes(n.id));
      assert.equal(errors(n, t).includes(E.cycle), g.cyclic.includes(n.id));
    });
}
test('цикл: статус сценария не образует цикл', () => {
  const t = project({
    scenarios: [{ ...node('a'), actions: [ON, { kind: 'scenario_status', scenarioId: 'a' }] }],
  });
  assert.deepEqual(errors(t.scenarios[0], t), []);
});

// ---------- K. Режим: облачный через push/sms и цепочку запусков ----------
const MODES = [
  { name: 'только устройство', actions: [ON], scenarios: [], mode: MODE.LOCAL },
  { name: 'push', actions: [ON, { kind: 'push', text: 'т' }], scenarios: [], mode: MODE.CLOUD },
  { name: 'sms', actions: [{ kind: 'sms', text: 'т' }], scenarios: [], mode: MODE.CLOUD },
  {
    name: 'колонка',
    actions: [{ kind: 'speaker', mode: 'say', target: 'all', text: 'т' }],
    scenarios: [],
    mode: MODE.LOCAL,
  },
  {
    name: 'запуск локального',
    actions: [run('p')],
    scenarios: [node('p')],
    mode: MODE.LOCAL,
  },
  {
    name: 'запуск облачного',
    actions: [run('p')],
    scenarios: [{ ...node('p'), actions: [{ kind: 'push', text: 'т' }] }],
    mode: MODE.CLOUD,
  },
  {
    name: 'облачный через два звена',
    actions: [run('p')],
    scenarios: [node('p', 'q'), { ...node('q'), actions: [{ kind: 'sms', text: 'т' }] }],
    mode: MODE.CLOUD,
  },
  {
    name: 'статус облачного не делает облачным',
    actions: [ON, { kind: 'scenario_status', scenarioId: 'p', status: 'disabled' }],
    scenarios: [{ ...node('p'), actions: [{ kind: 'push', text: 'т' }] }],
    mode: MODE.LOCAL,
  },
  {
    name: 'запуск отсутствующего',
    actions: [ON, run('nope')],
    scenarios: [],
    mode: MODE.LOCAL,
  },
  {
    name: 'тип вместо kind (type: push)',
    actions: [ON, { type: 'push', text: 'т' }],
    scenarios: [],
    mode: MODE.CLOUD,
  },
];
for (const c of MODES)
  test(`режим: ${c.name}`, () => {
    const t = project({ scenarios: c.scenarios });
    assert.equal(m.normalizeScenarioData(sc({ actions: c.actions }), t).mode, c.mode);
    assert.equal(m.scenarioMode(sc({ actions: c.actions }), t), c.mode);
  });

// ---------- L. Одна голова в локальном режиме ----------
const HEAD_REFS = [
  ['L1', 'L2', false],
  ['L1', 'M2', true],
  ['L9', 'M2', false],
  ['L9', 'L1', true],
  ['M1', 'L9', true],
  ['C1', 'R1', false],
];
for (const [cond, act, split] of HEAD_REFS)
  for (const cloud of [false, true]) {
    const condition = {
      kind: 'device',
      device: cond,
      ...m.scenarioDefaultEvent(T.positions.find((p) => p.code === cond)),
    };
    const actions = [
      { kind: 'device', device: act === 'M2' ? 'L9' : act, command: 'on' },
      ...(cloud ? [{ kind: 'push', text: 'т' }] : []),
    ];
    const deviceHead = (code) => T.positions.find((p) => p.code === code).parent;
    const crossing = deviceHead(cond) !== deviceHead(act === 'M2' ? 'L9' : act);
    test(`одна голова: ${cond} → ${act}, облачный=${cloud}`, () => {
      assert.equal(crossing, split);
      const result = errors(sc({ conditions: [condition], actions }));
      assert.deepEqual(result, split && !cloud ? [E.oneHead] : []);
    });
  }

// ---------- M. Расписания ----------
const TIMES = [
  ['00:00', true],
  ['23:59', true],
  ['07:30', true],
  ['24:00', false],
  ['7:30', false],
  ['07:60', false],
  ['07:30:00', false],
  ['', false],
];
const DATES = [
  ['2026-12-31', true],
  ['2028-02-29', true],
  ['2026-02-28', true],
  ['2026-02-29', false],
  ['2026-04-31', false],
  ['2026-13-01', false],
  ['2026-1-01', false],
  ['31.12.2026', false],
  ['', false],
];
for (const [time, okTime] of TIMES)
  for (const [date, okDate] of DATES)
    test(`дата и время ${label(date)} ${label(time)}`, () => {
      const expected = [...(okTime ? [] : [E.time]), ...(okDate ? [] : [E.date])];
      assert.deepEqual(errors(sc({ conditions: [{ kind: 'datetime', date, time }] })), expected);
    });
const DAYS = [
  [[1], true],
  [[7], true],
  [[1, 2, 3, 4, 5, 6, 7], true],
  [['3', 3, 1], true],
  [[], false],
  [[0], false],
  [[8], false],
  [[1.5], false],
  [[null], false],
  [undefined, false],
];
for (const [time, okTime] of TIMES)
  for (const [days, okDays] of DAYS)
    test(`время и день ${label(days)} ${label(time)}`, () => {
      const expected = [...(okTime ? [] : [E.time]), ...(okDays ? [] : [E.days])];
      assert.deepEqual(errors(sc({ conditions: [{ kind: 'weekly', time, days }] })), expected);
    });
test('расписание: дни без повторов и по порядку, часовой пояс проекта', () => {
  const n = m.normalizeScenarioData(
    sc({ conditions: [{ kind: 'weekly', time: '08:00', days: [5, '1', 5, 3] }] }),
    T,
  );
  assert.deepEqual(n.conditions[0], {
    kind: 'weekly',
    time: '08:00',
    days: [1, 3, 5],
    timeZone: 'project',
  });
});

// ---------- N. Название, фразы, связи, лимиты строк, неизвестные типы ----------
for (const [name, expected] of [
  ['Свет', []],
  [chars(160), []],
  [chars(161), [E.nameTooLong]],
  ['', [E.nameRequired]],
  ['   ', [E.nameRequired]],
  [undefined, [E.nameRequired]],
])
  test(`название длины ${String(name ?? '').length}`, () => {
    assert.deepEqual(errors(sc({ name })), expected);
  });
for (const [text, ok] of [
  ['включи свет', true],
  [chars(300), true],
  [chars(301), false],
  ['', false],
  ['   ', false],
])
  test(`фраза длины ${text.length}`, () => {
    assert.deepEqual(errors(sc({ conditions: [{ kind: 'phrase', text }] })), ok ? [] : [E.phrases]);
  });
const EV = (device, value = 'on') => ({ kind: 'device', device, property: 'state', value });
for (const [links, ok] of [
  [['AND'], true],
  [['OR'], true],
  [['XOR'], false],
  [['and'], false],
  [[''], false],
])
  test(`связь событий ${label(links)}`, () => {
    const raw = sc({ conditions: [EV('L1'), EV('R1')], deviceLinks: links });
    assert.deepEqual(errors(raw), ok ? [] : [E.links]);
  });
for (const [conditions, actions, expected] of [
  [50, 1, []],
  [51, 1, [E.tooManyRows]],
  [1, 100, []],
  [1, 101, [E.tooManyRows]],
])
  test(`лимит строк: условий ${conditions}, действий ${actions}`, () => {
    const raw = sc({
      conditions: Array.from({ length: conditions }, (_, i) => ({ kind: 'phrase', text: 'ф' + i })),
      actions: Array.from({ length: actions }, () => ON),
    });
    assert.deepEqual(errors(raw), expected);
  });
for (const kind of ['geo', 'sunset', 'DEVICE'])
  test(`неизвестный тип условия ${kind}`, () => {
    assert.deepEqual(errors(sc({ conditions: [{ kind }] })), [E.unknownCondition]);
  });
for (const kind of ['email', 'webhook', 'Delay'])
  test(`неизвестный тип действия ${kind}`, () => {
    assert.deepEqual(errors(sc({ actions: [ON, { kind }] })), [E.unknownAction]);
  });
test('пустой сценарий: все обязательные ошибки по порядку', () => {
  assert.deepEqual(errors({}), [E.nameRequired, E.noCondition, E.noAction]);
});
test('только задержка: нет действия и неверное место', () => {
  assert.deepEqual(errors(sc({ actions: [{ kind: 'delay', seconds: 3 }] })), [
    E.noAction,
    E.delayPlace,
  ]);
});
test('ошибки без повторов', () => {
  const raw = sc({
    actions: [
      { kind: 'push', text: '' },
      { kind: 'push', text: '' },
    ],
  });
  assert.deepEqual(errors(raw), [E.messageText('push')]);
});

// ---------- O. Нормализация: порядок, связи, миграция старых форматов ----------
test('нормализация: фразы → расписания → события устройств', () => {
  const n = m.normalizeScenarioData(
    sc({
      conditions: [EV('L1'), { kind: 'weekly', time: '09:00', days: [1] }, PHRASE, EV('R1')],
    }),
    T,
  );
  assert.deepEqual(
    n.conditions.map((c) => c.kind),
    ['phrase', 'weekly', 'device', 'device'],
  );
  assert.deepEqual(n.deviceLinks, ['OR']);
  assert.equal(n.schema, 3);
  assert.equal(n.logicOrder, 'or-of-and-groups');
});
for (const [devices, links, expected] of [
  [1, ['AND'], []],
  [2, [], ['OR']],
  [3, ['AND'], ['AND', 'OR']],
  [3, ['AND', 'AND', 'OR'], ['AND', 'AND']],
  [0, ['OR'], []],
])
  test(`нормализация связей: событий ${devices}, связи ${label(links)}`, () => {
    const conditions = [PHRASE, ...Array.from({ length: devices }, () => EV('L1'))];
    assert.deepEqual(
      m.normalizeScenarioData(sc({ conditions, deviceLinks: links }), T).deviceLinks,
      expected,
    );
  });
test('нормализация: связи без deviceLinks берутся из join событий', () => {
  const conditions = [EV('L1'), { ...EV('R1'), join: 'AND' }, { ...EV('L2'), join: 'OR' }];
  assert.deepEqual(m.normalizeScenarioData(sc({ conditions }), T).deviceLinks, ['AND', 'OR']);
});
test('миграция: voicePhrase + trigger → фраза и событие по умолчанию', () => {
  const n = m.normalizeScenarioData(
    { id: 'o1', name: 'Старый', voicePhrase: 'привет', trigger: 'M1', action: 'L1' },
    T,
  );
  assert.deepEqual(
    n.conditions.map((c) => c.kind),
    ['phrase', 'device'],
  );
  assert.equal(n.conditions[1].property, 'motion');
  assert.equal(n.conditions[1].value, 'detected');
  assert.deepEqual(n.actions, [{ kind: 'device', device: 'L1', command: 'on', channel: 1 }]);
  assert.equal(n.trigger, 'M1');
  assert.equal(n.voicePhrase, 'привет');
  assert.deepEqual(errors(n), []);
});
test('миграция: триггер-голова не создаёт событие', () => {
  const n = m.normalizeScenarioData({ name: 'Старый', voicePhrases: ['а'], trigger: 'H1' }, T);
  assert.deepEqual(n.events, []);
});
test('миграция: events + eventLogic AND, actionCommand off', () => {
  const n = m.normalizeScenarioData(
    {
      name: 'Старый',
      events: [EV('L1'), EV('R1', 'off')],
      eventLogic: 'AND',
      action: 'R1',
      actionCommand: 'off',
      head: 'H1',
    },
    T,
  );
  assert.deepEqual(n.deviceLinks, ['AND']);
  assert.equal(n.actions[0].command, 'off');
  assert.equal('head' in n, false);
  assert.equal('eventLogic' in n, false);
});
for (const [property, value, operator] of [
  ['temperature', '25', 'gt'],
  ['state', 'on', 'eq'],
])
  test(`событие по умолчанию: ${property}`, () => {
    const p = T.positions.find((x) => x.code === (property === 'state' ? 'L1' : 'C1'));
    assert.deepEqual(m.scenarioDefaultEvent(p), {
      device: p.code,
      property,
      operator,
      value,
      channel: 1,
    });
  });
test('нормализация не мутирует исходник', () => {
  const raw = sc({ conditions: [EV('L1'), PHRASE] });
  const before = JSON.stringify(raw);
  m.normalizeScenarioData(raw, T);
  assert.equal(JSON.stringify(raw), before);
});
for (const [input, expected] of [
  [
    { kind: 'phrase', text: '  тест  ' },
    { kind: 'phrase', text: 'тест' },
  ],
  [
    { kind: 'datetime', date: '2026-12-31', time: '20:00', timeZone: 'UTC' },
    { kind: 'datetime', date: '2026-12-31', time: '20:00', timeZone: 'project' },
  ],
  [
    { device: 'L1', value: 0 },
    { kind: 'device', device: 'L1', property: '', operator: 'eq', value: '0', channel: 1 },
  ],
])
  test(`нормализация строки условия ${input.kind || 'device'}`, () => {
    assert.deepEqual(
      m.normalizeScenarioData(sc({ conditions: [input] }), T).conditions[0],
      expected,
    );
  });

// ---------- P. Группы событий (ИЛИ групп из И) ----------
for (const [links, groups] of [
  [['AND', 'AND'], [3]],
  [
    ['OR', 'OR'],
    [1, 1, 1],
  ],
  [
    ['AND', 'OR'],
    [2, 1],
  ],
  [
    ['OR', 'AND'],
    [1, 2],
  ],
])
  test(`группы событий ${links.join('/')}`, () => {
    const n = m.normalizeScenarioData(
      sc({ conditions: [EV('L1'), EV('R1'), EV('L2')], deviceLinks: links }),
      T,
    );
    assert.deepEqual(
      m.scenarioGroups(n).map((g) => g.length),
      groups,
    );
  });
