// Правила каталога и матрица совместимости на самостоятельных синтетических данных
// (не на рабочем справочнике): типы, модели, настройки, протоколы, снятые модели, каналы.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCatalog,
  defaults,
  model,
  newTypeGroups,
  positionTypeForModel,
  validateCatalog,
} from './catalog.mjs';
import {
  availableModels,
  channelLabel,
  editorModelChoices,
  headSelectionAllowed,
  logicalDefaultName,
  physicalChannels,
  planModelChange,
  supportsModel,
} from './compatibility.mjs';
import { createDeviceCatalog } from '../scenarios/catalog.mjs';

const ch = (...labels) => labels.map((label, i) => ({ index: i + 1, label, short: 'к' + (i + 1) }));
function fixture() {
  return {
    catalogVersion: 'test-1',
    settings: [
      {
        id: 'mode',
        name: 'Режим',
        valueType: 'enum',
        options: [
          { id: 'a', label: 'Первый' },
          { id: 'b', label: 'Второй' },
        ],
        default: 'a',
      },
      {
        id: 'level',
        name: 'Уровень',
        valueType: 'number',
        min: 1,
        max: 9,
        step: 1,
        unit: 'ед.',
        default: 5,
      },
      { id: 'echo', name: 'Эхо', valueType: 'boolean', default: true },
      {
        id: 'tone',
        name: 'Тон',
        valueType: 'enum',
        options: [{ id: 'x', label: 'Икс' }],
        default: 'x',
        visibleWhen: { setting: 'mode', in: ['b'] },
      },
    ],
    deviceTypes: [
      {
        id: 'H',
        codePrefix: 'H',
        name: 'Голова',
        shortName: 'голова',
        kind: 'head',
        behavior: 'head',
        settings: [],
        logicalNameTemplate: null,
      },
      {
        id: 'K',
        codePrefix: 'K',
        name: 'Клавишник',
        shortName: 'клавишник',
        kind: 'executor',
        behavior: 'switch',
        settings: ['mode', 'level', 'echo', 'tone'],
        logicalNameTemplate: 'Линия — {label}',
      },
      {
        id: 'Q',
        codePrefix: 'Q',
        name: 'Сенсор',
        shortName: 'сенсор',
        kind: 'sensor',
        behavior: 'leak',
        settings: [],
        logicalNameTemplate: null,
      },
      {
        id: 'Z',
        codePrefix: 'Z',
        name: 'Пустой тип',
        shortName: 'пустой',
        kind: 'sensor',
        behavior: 'door',
        settings: [],
        logicalNameTemplate: null,
      },
    ],
    models: [
      {
        id: 'head-z',
        typeId: 'H',
        name: 'Голова Z',
        vendor: 'Тест',
        article: 'HZ',
        variant: '',
        protocols: ['zigbee'],
        logicalDevices: ch('Голова'),
        settings: [],
        status: 'allowed',
        headKind: 'hub',
      },
      {
        id: 'head-zm',
        typeId: 'H',
        name: 'Голова ZM',
        vendor: 'Тест',
        article: 'HZM',
        variant: '',
        protocols: ['zigbee', 'matter-wifi'],
        logicalDevices: ch('Голова'),
        settings: [],
        status: 'allowed',
        headKind: 'speaker',
      },
      {
        id: 'head-old',
        typeId: 'H',
        name: 'Голова снятая',
        vendor: 'Тест',
        article: 'HO',
        variant: '',
        protocols: ['zigbee'],
        logicalDevices: ch('Голова'),
        settings: [],
        status: 'disabled',
        headKind: 'hub',
      },
      {
        id: 'k1-white',
        typeId: 'K',
        name: 'Клавишник 1, белый',
        vendor: 'Тест',
        article: 'K-1',
        variant: 'белый',
        protocols: ['zigbee'],
        logicalDevices: ch('Клавиша'),
        settings: ['mode', 'level', 'echo', 'tone'],
        status: 'allowed',
      },
      {
        id: 'k1-black',
        typeId: 'K',
        name: 'Клавишник 1, чёрный',
        vendor: 'Тест',
        article: 'K-1',
        variant: 'чёрный',
        protocols: ['zigbee'],
        logicalDevices: ch('Клавиша'),
        settings: ['level'],
        status: 'allowed',
      },
      {
        id: 'k2',
        typeId: 'K',
        name: 'Клавишник 2',
        vendor: 'Тест',
        article: 'K-2',
        variant: '',
        protocols: ['zigbee'],
        logicalDevices: ch('Левая', 'Правая'),
        settings: ['mode', 'level'],
        status: 'allowed',
      },
      {
        id: 'k1-matter',
        typeId: 'K',
        name: 'Клавишник Matter',
        vendor: 'Тест',
        article: 'K-M',
        variant: '',
        protocols: ['matter-wifi'],
        logicalDevices: ch('Клавиша'),
        settings: ['level'],
        status: 'allowed',
      },
      {
        id: 'k1-old',
        typeId: 'K',
        name: 'Клавишник снятый',
        vendor: 'Тест',
        article: 'K-0',
        variant: '',
        protocols: ['zigbee'],
        logicalDevices: ch('Клавиша'),
        settings: ['level'],
        status: 'disabled',
      },
      {
        id: 'q1',
        typeId: 'Q',
        name: 'Сенсор 1',
        vendor: 'Тест',
        article: 'Q-1',
        variant: '',
        protocols: ['zigbee'],
        logicalDevices: ch('Канал'),
        settings: [],
        status: 'allowed',
      },
    ],
  };
}
const cat = createCatalog(fixture());
const t = {
  rooms: [{ id: 'r0', name: 'Без комнаты' }],
  positions: [
    { code: 'H1', type: 'head-head-z', model: 'head-z', parent: '', room: 'r0' },
    { code: 'H2', type: 'head-head-zm', model: 'head-zm', parent: '', room: 'r0' },
  ],
};

test('компиляция: типы позиций, снятые головы, пустые типы, модель и артикул раздельно', () => {
  assert.deepEqual(cat.issues, []);
  assert.equal(cat.version, 'test-1');
  assert.deepEqual(Object.keys(cat.positionTypes), ['head-head-z', 'head-head-zm', 'K', 'Q', 'Z']);
  assert.equal(cat.positionTypes.Z.empty, true);
  assert.equal(cat.positionTypes.K.empty, false);
  assert.equal(model(cat, 'k1-old').disabled, true);
  assert.deepEqual(
    [model(cat, 'k1-white').article, model(cat, 'k1-black').article],
    ['K-1', 'K-1'],
    'один артикул – две модели',
  );
  assert.equal(positionTypeForModel(model(cat, 'head-zm')), 'head-head-zm');
  assert.deepEqual(model(cat, 'head-zm').supports, ['zigbee', 'matter-wifi']);
  assert.equal(model(cat, 'k1-matter').protocol, 'matter-wifi');
  const [heads, devices] = newTypeGroups(cat);
  assert.equal(heads.options.length, 2);
  assert.deepEqual(devices.options.at(-1), {
    value: 'Z',
    label: 'Пустой тип — нет разрешённых моделей',
    disabled: true,
  });
});

test('настройки: порядок типа, подмножество модели, умолчания, boolean → Да/Нет', () => {
  assert.deepEqual(defaults(cat, 'k1-white'), { mode: 'a', level: 5, echo: 'yes', tone: 'x' });
  assert.deepEqual(defaults(cat, 'k1-black'), { level: 5 });
  const echo = model(cat, 'k1-white').params.find((q) => q.key === 'echo');
  assert.deepEqual([echo.type, echo.options, echo.labels.no], ['select', ['yes', 'no'], 'Нет']);
  const level = model(cat, 'k1-white').params.find((q) => q.key === 'level');
  assert.deepEqual([level.min, level.max, level.step, level.unit], [1, 9, 1, 'ед.']);
  assert.deepEqual(model(cat, 'k1-white').params.find((q) => q.key === 'tone').visibleWhen, {
    setting: 'mode',
    in: ['b'],
  });
});

test('правила каталога: нарушения выявляются', () => {
  const raw = fixture();
  raw.models.push({ ...raw.models[3], id: 'bad-type', typeId: 'NOPE' });
  raw.models.push({ ...raw.models[3], id: 'no-list', settings: undefined });
  raw.models.push({ ...raw.models[3], id: 'dup', settings: ['level', 'level'] });
  raw.models.push({ ...raw.models[3], id: 'dep', settings: ['tone'] });
  raw.models.push({ ...raw.models[0], id: 'head-set', settings: ['level'] });
  const issues = validateCatalog(raw);
  assert.deepEqual(issues, [
    'Модель bad-type: неизвестный тип NOPE',
    'Модель no-list: не задан список settings',
    'Модель dup: повторы в settings',
    'Модель dep: настройка tone требует mode',
    'Модель head-set: настройка level не входит в тип H',
    'Модель head-set: у головного устройства нет настроек',
  ]);
});

test('матрица совместимости: протокол головы × протокол модели, снятые модели, каналы', () => {
  const zigbeeHead = model(cat, 'head-z');
  const matterHead = model(cat, 'head-zm');
  const matrix = ['k1-white', 'k1-matter', 'q1'].map((id) => [
    id,
    supportsModel(zigbeeHead, model(cat, id)),
    supportsModel(matterHead, model(cat, id)),
  ]);
  assert.deepEqual(matrix, [
    ['k1-white', true, true],
    ['k1-matter', false, true],
    ['q1', true, true],
  ]);
  assert.equal(supportsModel(model(cat, 'k1-white'), model(cat, 'q1')), false, 'не голова');
  assert.deepEqual(
    availableModels(cat, 'K', 'H1', t).map((m) => m.id),
    ['k1-white', 'k1-black', 'k2'],
  );
  assert.deepEqual(
    availableModels(cat, 'K', 'H2', t).map((m) => m.id),
    ['k1-white', 'k1-black', 'k2', 'k1-matter'],
  );
  assert.ok(availableModels(cat, 'K', 'H1', t, 'k1-old').some((m) => m.id === 'k1-old'));
  assert.deepEqual(
    availableModels(cat, 'head-head-z', '', t).map((m) => m.id),
    ['head-z'],
    'снятая голова не предлагается',
  );
  const p = { code: 'K1', type: 'K', model: 'k1-matter', parent: 'H1', room: 'r0' };
  assert.equal(headSelectionAllowed(cat, t, p, 'H1'), false);
  assert.equal(headSelectionAllowed(cat, t, p, 'H2'), true);
  const two = { code: 'K2', type: 'K', model: 'k2', parent: 'H1', room: 'r0' };
  assert.equal(physicalChannels(cat, two), 2);
  assert.equal(channelLabel(cat, two, 2), 'Правая');
  assert.equal(logicalDefaultName(cat, two, 1), 'Линия — левая');
  assert.deepEqual(
    editorModelChoices(cat, t, { ...p, model: 'k1-white', parent: 'H2' }).map((o) => o.value),
    ['k1-white', 'k1-black', 'k1-matter'],
    'только то же число каналов',
  );
});

test('смена модели сбрасывает неподдерживаемые настройки', () => {
  const p = {
    code: 'K1',
    type: 'K',
    model: 'k1-white',
    parent: 'H1',
    room: 'r0',
    params: { mode: 'b', level: 3, echo: 'no', tone: 'x' },
    apply: { mode: true, level: true },
  };
  const r = planModelChange(cat, t, p, 'k1-black');
  assert.equal(r.ok, true);
  assert.deepEqual(r.position.params, { level: 3 });
  assert.deepEqual(r.position.apply, { level: true });
  assert.deepEqual(r.lost, ['Режим', 'Эхо', 'Тон']);
});

test('каталог сценариев: поведение, каналы, тип головы', () => {
  const sc = createDeviceCatalog(fixture());
  assert.equal(sc.categoryOf({ type: 'head-head-zm' }), 'head');
  assert.equal(sc.categoryOf({ type: 'head-head-old' }), '', 'снятая голова не тип позиции');
  assert.equal(sc.categoryOf({ type: 'Q' }), 'leak');
  assert.equal(sc.physicalChannels({ model: 'k2' }), 2);
  assert.equal(sc.channelLabel({ model: 'k2' }, 3), '3-й канал');
  assert.equal(sc.headKind({ model: 'head-zm' }), 'speaker');
});

test('рабочий справочник: только прикладные поля, без служебных метаданных', async () => {
  const { DEVICE_CATALOG } = await import('./device-catalog.mjs');
  const keys = (list) => [...new Set(list.flatMap((x) => Object.keys(x)))].sort();
  assert.deepEqual(Object.keys(DEVICE_CATALOG).sort(), [
    'catalogVersion',
    'deviceTypes',
    'models',
    'settings',
  ]);
  const allowed = {
    settings: [
      'default',
      'id',
      'max',
      'min',
      'name',
      'options',
      'step',
      'unit',
      'valueType',
      'visibleWhen',
    ],
    deviceTypes: [
      'behavior',
      'codePrefix',
      'id',
      'kind',
      'logicalNameTemplate',
      'name',
      'settings',
      'shortName',
    ],
    models: [
      'article',
      'headKind',
      'id',
      'logicalDevices',
      'name',
      'protocols',
      'settings',
      'status',
      'typeId',
      'variant',
      'vendor',
    ],
  };
  for (const [part, list] of Object.entries(allowed))
    for (const key of keys(DEVICE_CATALOG[part])) assert.ok(list.includes(key), part + '.' + key);
  assert.deepEqual(validateCatalog(DEVICE_CATALOG), []);
  assert.ok(Object.isFrozen(DEVICE_CATALOG.models[0].logicalDevices));
});
