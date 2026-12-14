import test from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG_VERSION, DEVICE_CATALOG } from './device-catalog.ts';
import {
  createCatalog,
  catalogV812,
  compileSetting,
  newTypeGroups,
  positionTypeForModel,
  protocolName,
  model,
} from './catalog.ts';
import {
  MESSAGES,
  supportsModel,
  availableModels,
  editorModelChoices,
  headChoices,
  headField,
  headSelectionAllowed,
  planModelChange,
  planParentChange,
  ensureChannels,
  endpoint,
  logicalPositions,
  channelShort,
  logicalDefaultName,
  uniqueLogicalName,
  deviceDescriptor,
  nextCode,
  initialAddType,
  addDialogState,
  modelInfo,
  checkDialogParent,
  checkDialogModel,
  validateNewPosition,
  materializePosition,
  compatibilityIssues,
} from './compatibility.ts';

const cat = catalogV812();
const clone = (o) => JSON.parse(JSON.stringify(o));

// Каталог с периферией Matter over Wi-Fi и урезанной моделью — для веток, которых нет в v8.12.
function syntheticCatalog() {
  const raw = clone(DEVICE_CATALOG);
  raw.models.push({
    ...clone(raw.models.find((m) => m.id === 'SBDV-00202-white')),
    id: 'TEST-P-MATTER',
    name: 'Розетка Matter',
    protocols: ['matter-wifi'],
  });
  raw.models.find((m) => m.id === 'SBDV-00196-white').settings = ['powerRestore'];
  return createCatalog(raw);
}

function template(extra = []) {
  return {
    id: 't',
    family: 'f',
    name: 'Тест',
    rooms: [
      { id: 'r0', name: 'Без комнаты' },
      { id: 'r1', name: 'Кухня-гостиная' },
      { id: 'r2', name: 'Прихожая' },
    ],
    codeSeq: { H: 1, S: 1, Ms: 1 },
    positions: [
      {
        type: 'head-speaker',
        code: 'H1',
        positionId: 'p1',
        name: 'Колонка SberBoom Home',
        room: 'r1',
        model: 'speaker',
        parent: '',
        params: {},
        apply: {},
      },
      {
        type: 'S',
        code: 'S1',
        positionId: 'p2',
        name: 'Свет кухни',
        room: 'r1',
        model: 'SBDV-00200-white',
        parent: 'H1',
        params: {},
        apply: {},
        channels: [
          { id: 'S1~1', index: 1, name: 'Свет кухни', room: 'r1', settings: {}, apply: {} },
          { id: 'S1~2', index: 2, name: 'Подсветка кухни', room: 'r1', settings: {}, apply: {} },
        ],
      },
      {
        type: 'Ms',
        code: 'Ms1',
        positionId: 'p3',
        name: 'Датчик движения',
        room: 'r2',
        model: 'SBDV-00029',
        parent: 'H1',
        params: {},
        apply: {},
      },
      ...extra,
    ],
  };
}
const hub = {
  type: 'head-hub',
  code: 'H2',
  positionId: 'p9',
  name: 'Умный хаб Sber',
  room: 'r2',
  model: 'hub',
  parent: '',
  params: {},
  apply: {},
};
const speaker2 = {
  ...hub,
  type: 'head-speaker2',
  code: 'H3',
  name: 'Колонка СберБум 2.0',
  model: 'speaker2',
};

test('каталог v8.12: версия, состав, правила без нарушений', () => {
  assert.equal(cat.version, '8.12.0');
  assert.equal(CATALOG_VERSION, cat.version);
  assert.equal(cat.models.length, 30);
  assert.equal(cat.deviceTypes.size, 17);
  assert.equal(cat.settingDefs.size, 12);
  assert.deepEqual(cat.issues, []);
  assert.equal(model(cat, 'SMART-PWM-101-72-DIM-PD-IN').disabled, true);
  assert.deepEqual(Object.keys(cat.positionTypes).slice(0, 3), [
    'head-speaker',
    'head-speaker2',
    'head-hub',
  ]);
  assert.equal(cat.positionTypes.Ps.empty, true);
  assert.equal(cat.positionTypes.Ts.empty, true);
  assert.equal(cat.positionTypes.S.empty, false);
  assert.equal(cat.positionTypes.G.name, 'Шлюз кондиционера');
  assert.equal(Object.isFrozen(cat.models[0]), true);
});

test('каталог: настройки компилируются как в прототипе', () => {
  const s = model(cat, 'SBDV-00197-white').params.map((q) => q.key);
  assert.deepEqual(s, [
    'powerRestore',
    'load',
    'lightType',
    'lightMode',
    'indicatorColor',
    'indicatorBrightness',
  ]);
  const lightType = model(cat, 'SBDV-00197-white').params.find((q) => q.key === 'lightType');
  assert.deepEqual(lightType.visibleWhen, { setting: 'load', in: ['light'] });
  const b = compileSetting({ id: 'x', name: 'X', valueType: 'boolean', default: true });
  assert.deepEqual(
    [b.type, b.options, b.value, b.labels.no],
    ['select', ['yes', 'no'], 'yes', 'Нет'],
  );
  assert.deepEqual(model(cat, 'speaker').params, []);
  assert.deepEqual(model(cat, 'speaker2').supports, ['zigbee', 'matter-wifi']);
  assert.equal(model(cat, 'speaker2').protocol, undefined);
  assert.equal(protocolName('matter-wifi'), 'Matter over Wi-Fi');
  assert.equal(positionTypeForModel(model(cat, 'hub')), 'head-hub');
  assert.equal(positionTypeForModel(model(cat, 'JetHome-WS7')), 'CC');
});

test('каталог: нарушения правил выявляются', () => {
  const raw = clone(DEVICE_CATALOG);
  raw.models.find((m) => m.id === 'SBDV-00197-white').settings = ['lightType', 'lightType'];
  raw.models.find((m) => m.id === 'speaker').settings = ['load'];
  const issues = createCatalog(raw).issues;
  assert.ok(issues.includes('Модель SBDV-00197-white: повторы в settings'));
  assert.ok(issues.includes('Модель SBDV-00197-white: настройка lightType требует load'));
  assert.ok(issues.includes('Модель speaker: настройка load не входит в тип H'));
  assert.ok(issues.includes('Модель speaker: у головного устройства нет настроек'));
});

test('диалог: группы типов и пометка «нет разрешённых моделей»', () => {
  const [heads, devices] = newTypeGroups(cat);
  assert.equal(heads.label, 'Головные устройства (тип и модель)');
  assert.deepEqual(
    heads.options.map((o) => o.label),
    ['Колонка SberBoom Home', 'Колонка СберБум 2.0', 'Умный хаб Sber'],
  );
  assert.equal(devices.label, 'Устройства (тип → модель)');
  assert.equal(devices.options.length, 16);
  const ps = devices.options.find((o) => o.value === 'Ps');
  assert.deepEqual(ps, {
    value: 'Ps',
    label: 'Датчик присутствия — нет разрешённых моделей',
    disabled: true,
  });
});

test('совместимость: протокол головы, снятые модели, keep', () => {
  assert.equal(supportsModel(model(cat, 'speaker'), model(cat, 'SBDV-00029')), true);
  assert.equal(supportsModel(model(cat, 'SBDV-00029'), model(cat, 'SBDV-00029')), false);
  assert.equal(supportsModel(model(cat, 'speaker'), undefined), false);
  const t = template();
  assert.equal(availableModels(cat, 'S', 'H1', t).length, 8);
  assert.deepEqual(
    availableModels(cat, 'D', 'H1', t).map((m) => m.id),
    ['SMART-TRIAC-601-72-PD-IN'],
  );
  assert.equal(availableModels(cat, 'D', 'H1', t, 'SMART-PWM-101-72-DIM-PD-IN').length, 2);
  assert.deepEqual(availableModels(cat, 'S', 'HX', t), [], 'без головы моделей нет');
  assert.deepEqual(
    availableModels(cat, 'head-hub', '', t).map((m) => m.id),
    ['hub'],
  );
  assert.deepEqual(availableModels(cat, 'nope', 'H1', t), []);
});

test('совместимость: Matter-периферия только к голове с Matter', () => {
  const sc = syntheticCatalog();
  const t = template([hub, speaker2]);
  assert.deepEqual(
    availableModels(sc, 'P', 'H2', t).map((m) => m.id),
    ['SBDV-00202-white', 'SBDV-00202-carbon'],
  );
  assert.ok(availableModels(sc, 'P', 'H3', t).some((m) => m.id === 'TEST-P-MATTER'));
  const p = { type: 'P', code: 'P1', model: 'TEST-P-MATTER', parent: 'H3', room: 'r0' };
  assert.deepEqual(headChoices(sc, t, p), [
    {
      value: 'H1',
      label: 'H1 · Колонка SberBoom Home · Кухня-гостиная — не поддерживает Matter over Wi-Fi',
      disabled: true,
    },
    {
      value: 'H2',
      label: 'H2 · Умный хаб Sber · Прихожая — не поддерживает Matter over Wi-Fi',
      disabled: true,
    },
    { value: 'H3', label: 'H3 · Колонка СберБум 2.0 · Прихожая', disabled: false },
  ]);
  assert.equal(headSelectionAllowed(sc, t, p, 'H2'), false);
  assert.equal(headSelectionAllowed(sc, t, p, 'H3'), true);
  assert.deepEqual(planParentChange(sc, t, p, 'H1'), {
    ok: false,
    message: MESSAGES.reassignForbidden,
  });
  assert.deepEqual(planParentChange(sc, t, p, 'H3').position.parent, 'H3');
});

test('поле головного устройства: одно головное — только чтение', () => {
  const t = template();
  const s1 = t.positions[1];
  assert.deepEqual(headField(cat, t, s1), { kind: 'readonly', text: 'H1 · Колонка SberBoom Home' });
  assert.deepEqual(headField(cat, { ...t, positions: [s1] }, s1), {
    kind: 'readonly',
    text: 'Нет головного устройства',
  });
  assert.deepEqual(headField(cat, t, t.positions[0]), { kind: 'none' });
  const multi = template([hub]);
  const f = headField(cat, multi, s1);
  assert.equal(f.kind, 'select');
  assert.deepEqual(
    f.options.map((o) => o.value),
    ['H1', 'H2'],
  );
  assert.deepEqual(planParentChange(cat, t, s1, 'H1'), { ok: true, noop: true, position: s1 });
  assert.equal(planParentChange(cat, multi, s1, 'H2').position.parent, 'H2');
  assert.equal(planParentChange(cat, multi, multi.positions[0], 'H2').noop, true);
});

test('селект модели в карточке: тот же тип и число каналов', () => {
  const t = template();
  const twoCh = editorModelChoices(cat, t, t.positions[1]).map((o) => o.value);
  assert.deepEqual(twoCh, [
    'SBDV-00200-white',
    'SBDV-00200-carbon',
    'SBDV-00199-white',
    'SBDV-00199-carbon',
  ]);
  assert.equal(
    editorModelChoices(cat, t, t.positions[1])[0].label,
    'Умный выключатель 2-к AtlasDesign Smart, с опц. нейтралью, белый · Zigbee',
  );
  assert.deepEqual(
    editorModelChoices(cat, t, t.positions[2]).map((o) => o.value),
    ['SBDV-00029', 'SMART-ZB-1002-11-52-IN'],
  );
});

test('смена модели: запреты с дословными текстами', () => {
  const t = template();
  const [h1, s1, ms1] = t.positions;
  assert.deepEqual(planModelChange(cat, t, h1, 'hub'), {
    ok: false,
    message: 'Модель головного устройства зафиксирована при создании позиции',
  });
  assert.deepEqual(planModelChange(cat, t, ms1, 'SBDV-00030'), {
    ok: false,
    message: 'Модель не соответствует неизменяемому типу позиции',
  });
  assert.equal(planModelChange(cat, t, ms1, 'nope').message, MESSAGES.modelTypeMismatch);
  assert.deepEqual(planModelChange(cat, t, s1, 'SBDV-00197-white'), {
    ok: false,
    message: 'Число каналов должно совпадать. Для другого числа каналов создайте новое устройство',
  });
  const orphan = { ...ms1, parent: 'HX' };
  assert.deepEqual(planModelChange(cat, t, orphan, 'SMART-ZB-1002-11-52-IN'), {
    ok: false,
    message: 'Протокол модели не поддерживается головным устройством',
  });
  const ok = planModelChange(cat, t, s1, 'SBDV-00199-carbon');
  assert.equal(ok.ok, true);
  assert.equal(ok.position.model, 'SBDV-00199-carbon');
  assert.deepEqual(
    ok.position.channels.map((c) => c.name),
    ['Свет кухни', 'Подсветка кухни'],
  );
  assert.equal(ok.message, undefined);
  assert.equal(s1.model, 'SBDV-00200-white', 'вход не мутирован');
});

test('смена модели: сброс неподдерживаемых настроек', () => {
  const sc = syntheticCatalog();
  const t = template();
  const p = {
    type: 'S',
    code: 'S2',
    name: 'Выключатель',
    room: 'r0',
    model: 'SBDV-00197-white',
    parent: 'H1',
    params: { powerRestore: 'on', load: 'light', lightType: 'led' },
    apply: { load: true, powerRestore: true },
  };
  const r = planModelChange(sc, t, p, 'SBDV-00196-white');
  assert.equal(r.ok, true);
  assert.deepEqual(r.position.params, { powerRestore: 'on' });
  assert.deepEqual(r.position.apply, { powerRestore: true });
  assert.deepEqual(r.lost, ['Что подключено', 'Тип света']);
  assert.equal(
    r.message,
    'Новая модель не поддерживает настройки: Что подключено, Тип света. Значения сброшены',
  );
  const back = planModelChange(sc, t, r.position, 'SBDV-00197-white');
  assert.equal(
    back.position.params.load,
    model(sc, 'SBDV-00197-white').params.find((q) => q.key === 'load').value,
  );
  assert.deepEqual(back.lost, []);
});

test('многоканальные: каналы, ключи, подписи', () => {
  const t = template();
  const s1 = t.positions[1];
  const ep = endpoint(cat, t, 'S1~2');
  assert.deepEqual(
    [ep.key, ep.code, ep.index, ep.name, ep.physical.code],
    ['S1~2', 'S1', 2, 'Подсветка кухни', 'S1'],
  );
  assert.equal(endpoint(cat, t, 'S1', 2).key, 'S1~2');
  assert.equal(endpoint(cat, t, 'Ms1').key, 'Ms1');
  assert.equal(endpoint(cat, t, 'Z9'), null);
  assert.deepEqual(
    logicalPositions(cat, t).map((e) => e.key),
    ['H1', 'S1~1', 'S1~2', 'Ms1'],
  );
  assert.equal(channelShort(cat, s1, 1), '2-к выключатель (левая)');
  assert.equal(deviceDescriptor(cat, ep), '2-к выключатель (правая) · H1');
  assert.equal(deviceDescriptor(cat, endpoint(cat, t, 'Ms1')), 'Датчик движения · H1');
  assert.equal(deviceDescriptor(cat, endpoint(cat, t, 'H1')), 'Головное устройство');
  assert.equal(
    logicalDefaultName(cat, { type: 'S', model: 'SBDV-00200-white' }, 1),
    'Свет — левая клавиша',
  );
  assert.equal(
    logicalDefaultName(cat, { type: 'CC', model: 'JetHome-WS7' }, 3),
    'Контакт — вход 3',
  );
  assert.equal(
    logicalDefaultName(cat, { type: 'R', model: 'SBDV-00302' }, 1),
    'Нагрузка — 1-й канал',
  );
  const fresh = ensureChannels(cat, {
    code: 'CC1',
    type: 'CC',
    name: 'Двери',
    room: 'r2',
    model: 'JetHome-WS7',
    params: {},
  });
  assert.deepEqual(
    fresh.channels.map((c) => [c.id, c.name, c.room]),
    [
      ['CC1~1', 'Двери', 'r2'],
      ['CC1~2', 'Двери · вход 2', 'r2'],
      ['CC1~3', 'Двери · вход 3', 'r2'],
    ],
  );
  const single = { code: 'Ms1', model: 'SBDV-00029' };
  assert.equal(ensureChannels(cat, single), single);
});

test('уникальные имена логических устройств', () => {
  const t = template();
  assert.equal(uniqueLogicalName(cat, t, 'Свет кухни'), 'Свет кухни 2');
  assert.equal(uniqueLogicalName(cat, t, 'датчик движения'), 'датчик движения 2');
  assert.equal(uniqueLogicalName(cat, t, 'Новое', new Set(['новое', 'новое 2'])), 'Новое 3');
});

test('коды: не переиспользуются, учитывают реестр и версии семьи', () => {
  const t = template();
  assert.equal(nextCode(cat, t, 'S'), 'S2');
  assert.equal(nextCode(cat, t, 'Ws'), 'Ws1');
  assert.equal(nextCode(cat, t, 'head-hub'), 'H2');
  assert.equal(nextCode(cat, t, 'S', { ledgerCodes: ['S1', 'S5', 'Ws9'] }), 'S6');
  assert.equal(nextCode(cat, t, 'S', { versionCodes: ['S3'] }), 'S4');
  assert.equal(nextCode(cat, { ...t, codeSeq: { S: 7 } }, 'S'), 'S8');
  assert.equal(
    nextCode(cat, t, 'Ms', { ledgerCodes: ['THs4'] }),
    'Ms2',
    'префикс сопоставляется строго',
  );
});

test('диалог: тип по умолчанию и отсутствие головы', () => {
  const t = template();
  assert.equal(initialAddType(cat, t), 'S');
  const empty = { ...t, positions: [] };
  assert.equal(initialAddType(cat, empty), 'head-speaker');
  const head = addDialogState(cat, empty, { type: 'head-speaker' });
  assert.deepEqual(head, { kind: 'head', model: 'speaker', parent: '', primaryDisabled: false });
  const st = addDialogState(cat, empty, { type: 'S' });
  assert.deepEqual(st.parentField, {
    kind: 'message',
    text: 'Сначала добавьте головное устройство.',
  });
  assert.equal(st.primaryDisabled, true);
  assert.deepEqual(st.models, []);
});

test('диалог: пустой или неизвестный тип даёт пустые строки, а не undefined', () => {
  // Снятие выбора в SDDS Select приходит как ''. Диалог сравнивает модель со строкой
  // в состоянии: undefined здесь зацикливал рендер (белая страница редактора).
  for (const type of ['', 'нет-такого-типа']) {
    const st = addDialogState(cat, template(), { type });
    assert.equal(st.kind, 'unknown');
    assert.equal(st.model, '');
    assert.deepEqual(st.models, []);
    assert.equal(st.primaryDisabled, true);
  }
});

test('диалог: выбор модели, названия каналов, поле головы', () => {
  const t = template();
  const none = addDialogState(cat, t, { type: 'S' });
  assert.equal(none.placeholder, 'Выберите модель');
  assert.equal(
    none.logicalHint,
    'Выберите модель — затем укажите название и комнату для каждого логического устройства.',
  );
  assert.equal(none.primaryDisabled, true);
  assert.deepEqual(none.parentField, { kind: 'hidden' });
  const one = addDialogState(cat, t, { type: 'D' });
  assert.equal(one.model, 'SMART-TRIAC-601-72-PD-IN', 'единственная модель выбирается сразу');
  assert.equal(one.placeholder, null);
  assert.deepEqual(one.channels, [{ index: 1, title: null, name: 'Диммер освещения', room: 'r0' }]);
  assert.equal(
    one.modelInfo,
    'Артикул SMART-TRIAC-601-72-PD-IN · Zigbee · логических устройств: 1 · настройки: Нижний порог яркости',
  );
  const ms = addDialogState(cat, t, { type: 'Ms', model: 'SBDV-00029' });
  assert.equal(ms.channels[0].name, 'Датчик движения 2');
  const sw = addDialogState(cat, t, { type: 'S', model: 'SBDV-00200-white' });
  assert.deepEqual(
    sw.channels.map((c) => [c.title, c.name]),
    [
      ['Левая клавиша', 'Свет — левая клавиша'],
      ['Правая клавиша', 'Свет — правая клавиша'],
    ],
  );
  assert.equal(sw.primaryDisabled, false);
  const multi = addDialogState(cat, template([hub]), { type: 'Ms', parent: 'H2' });
  assert.equal(multi.parentField.kind, 'select');
  assert.equal(multi.parentField.value, 'H2');
  assert.match(
    modelInfo(model(cat, 'JetHome-WS7')),
    /логических устройств: 3 \(Вход 1, Вход 2, Вход 3\) · индивидуальных настроек нет$/,
  );
});

test('диалог: проверки смены головы и модели', () => {
  const sc = syntheticCatalog();
  const t = template([hub, speaker2]);
  assert.deepEqual(checkDialogParent(sc, t, { type: 'P', model: 'TEST-P-MATTER' }, 'H2'), {
    ok: false,
    message: 'Протокол не поддерживается',
  });
  assert.deepEqual(checkDialogParent(sc, t, { type: 'P', model: '' }, 'H2'), { ok: true });
  assert.deepEqual(checkDialogModel(sc, t, { type: 'P', model: 'TEST-P-MATTER', parent: 'H1' }), {
    ok: false,
    message: 'Модель не подходит головному устройству',
    resetModel: true,
  });
  assert.deepEqual(checkDialogModel(sc, t, { type: 'P', model: 'TEST-P-MATTER', parent: 'H3' }), {
    ok: true,
  });
});

test('новая позиция: проверки и сборка', () => {
  const t = template();
  const bad = (input) => validateNewPosition(cat, t, input).message;
  assert.equal(bad({ type: 'S' }), 'Проверьте модель, комнату и головное устройство');
  assert.equal(
    bad({ type: 'S', model: 'SBDV-00029', parent: 'H1', room: 'r0' }),
    MESSAGES.checkModelRoomHead,
  );
  assert.equal(
    bad({ type: 'Ms', model: 'SBDV-00029', parent: 'H1', room: 'r9' }),
    MESSAGES.checkModelRoomHead,
  );
  assert.equal(
    bad({ type: 'Ms', model: 'SBDV-00029', parent: '', room: 'r0' }),
    MESSAGES.checkModelRoomHead,
  );
  assert.equal(bad({ type: 'zzz' }), MESSAGES.checkModelRoomHead);
  const twoCh = { type: 'S', model: 'SBDV-00200-white', parent: 'H1' };
  assert.equal(
    bad({
      ...twoCh,
      channels: [
        { name: 'А', room: 'r1' },
        { name: 'а', room: 'r1' },
      ],
    }),
    'Укажите разные названия и комнаты логических устройств',
  );
  assert.equal(
    bad({
      ...twoCh,
      channels: [
        { name: 'А', room: 'r1' },
        { name: '', room: 'r1' },
      ],
    }),
    MESSAGES.channelsNamesRooms,
  );
  assert.equal(
    bad({
      ...twoCh,
      channels: [
        { name: 'А', room: 'r1' },
        { name: 'Б', room: 'r7' },
      ],
    }),
    MESSAGES.channelsNamesRooms,
  );

  const ms = validateNewPosition(cat, t, {
    type: 'Ms',
    model: 'SBDV-00029',
    parent: 'H1',
    room: 'r2',
    name: '  ',
  });
  assert.equal(ms.draftPosition.name, 'Датчик движения', 'пустое имя → название типа');
  const head = validateNewPosition(cat, t, {
    type: 'head-hub',
    room: 'r1',
    name: 'Мой хаб',
    parent: 'H1',
  });
  assert.deepEqual(
    [head.draftPosition.name, head.draftPosition.parent, head.draftPosition.model],
    ['Умный хаб Sber', '', 'hub'],
  );

  const sw = validateNewPosition(cat, t, {
    ...twoCh,
    channels: [
      { name: 'Свет', room: 'r1' },
      { name: 'Бра', room: 'r2' },
    ],
  });
  assert.equal(sw.ok, true);
  assert.deepEqual([sw.draftPosition.name, sw.draftPosition.room], ['Свет', 'r1']);
  assert.equal(sw.draftPosition.params.load, 'light');
  const done = materializePosition(cat, t, sw.draftPosition, 'S2', 'pos42');
  assert.equal(done.message, 'Добавлена позиция S2');
  assert.equal(done.selected, 'S2~1');
  assert.equal(done.template.codeSeq.S, 2);
  assert.deepEqual(
    done.position.channels.map((c) => [c.id, c.name, c.room]),
    [
      ['S2~1', 'Свет', 'r1'],
      ['S2~2', 'Бра', 'r2'],
    ],
  );
  assert.equal(t.positions.length, 3, 'исходный шаблон не мутирован');
  assert.deepEqual(compatibilityIssues(cat, done.template), []);
});

test('ошибки совместимости по шаблону', () => {
  const t = template();
  t.positions[0] = { ...t.positions[0], parent: 'H9', name: 'Колонка' };
  t.positions[2] = { ...t.positions[2], parent: 'H7' };
  t.positions.push({
    type: 'S',
    code: 'S3',
    model: 'SBDV-00029',
    parent: 'H1',
    name: 'x',
    room: 'r0',
  });
  assert.deepEqual(compatibilityIssues(cat, t), [
    'У головного устройства не должно быть родителя',
    'Название головного устройства должно совпадать с моделью: H1',
    'Не найдено совместимое головное устройство: Ms1',
    'Модель не соответствует типу позиции: S3',
  ]);
});
