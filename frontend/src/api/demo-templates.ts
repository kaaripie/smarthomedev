/**
 * Опубликованные шаблоны демо-сида: две самостоятельно подготовленные синтетические
 * конфигурации («Однокомнатная» v2 → t1, «Двухкомнатная» v1 → t2). Это не выгрузка
 * эталонных квартир: состав, названия, сценарии, план и проверки придуманы для демонстрации
 * правил ЛК — комнаты, головные Hn, двухканальный выключатель S1, настройки «Применять при
 * наладке», ярлыки и комментарий на плане, локальные и облачные сценарии, проверки инженера
 * трёх типов. Экранный контракт: id t1/t2, коды H1/H2/H3, S1 (2 канала), S2, Ws1, Ms1.
 *
 * Позиции собираются функциями редактора (validateNewPosition / materializePosition), сценарии —
 * нормализатором модуля сценариев, поэтому снимок совпадает с тем, что сохранил бы редактор.
 * Атрибуция — только id демо-аккаунта и синтетические даты, персональных данных нет.
 * Применяется ТОЛЬКО к новому демо или явному демосбросу (demo/initial-state.ts).
 */
import type { EngineerCheck, ScenarioInput, Template } from '../types/domain.ts';
import type { Catalog } from '../template_editor/catalog.ts';
import { catalogV812 } from '../template_editor/catalog.ts';
import { materializePosition, validateNewPosition } from '../template_editor/compatibility.ts';
import { scenarioModel } from '../scenarios/v8_12.ts';

const NO_ROOM = { id: 'r0', name: 'Без комнаты' };

/**
 * Устройство конфигурации: code, type, model, parent, room | channels [[name, room]],
 * name, params (переопределения умолчаний), apply (настройки «Применять при наладке»).
 */
interface DeviceSpec {
  code: string;
  type: string;
  model?: string;
  parent?: string;
  name?: string;
  room?: string;
  channels?: Array<[string, string]>;
  params?: Record<string, unknown>;
  apply?: Record<string, boolean>;
}

function addDevice(cat: Catalog, family: string, t: Template, spec: DeviceSpec) {
  const checked = validateNewPosition(cat, t, {
    type: spec.type,
    model: spec.model,
    parent: spec.parent || '',
    name: spec.name,
    room: spec.room,
    channels: spec.channels?.map(([name, room]) => ({ name, room })),
  });
  if (!checked.ok) throw new Error('demo-templates: ' + spec.code + ' — ' + checked.message);
  const { template, position } = materializePosition(
    cat,
    t,
    // ok: true всегда несёт черновик позиции.
    checked.draftPosition!,
    spec.code,
    family + ':' + spec.code,
  );
  const tune = (target: object | undefined) => {
    Object.assign(target as object, spec.params || {});
  };
  if (position.channels) {
    for (const channel of position.channels) {
      tune(channel.settings);
      channel.apply = { ...(spec.apply || {}) };
    }
  } else {
    tune(position.params);
    position.apply = { ...(spec.apply || {}) };
  }
  return template;
}

interface TemplateSpec {
  rooms: Array<[string, string]>;
  devices: DeviceSpec[];
  pins: Template['pins'];
  scenarios: ScenarioInput[];
  engineerChecks: EngineerCheck[];
  stamps: ReturnType<typeof stamps>;
}

function buildTemplate(
  family: string,
  { rooms, devices, pins, scenarios, engineerChecks, stamps }: TemplateSpec,
) {
  const cat = catalogV812();
  // Черновик содержимого без реквизитов (id, версия): их добавляет состояние реестра.
  let t = {
    rooms: [NO_ROOM, ...rooms.map(([id, name]) => ({ id, name }))],
    positions: [],
    codeSeq: {},
  } as unknown as Template;
  for (const spec of devices) t = addDevice(cat, family, t, spec);
  t.pins = pins;
  t.image = '';
  t.scenarios = [];
  for (const sc of scenarios) t.scenarios.push(scenarioModel.normalizeScenarioData(sc, t));
  return {
    ...t,
    extra: [],
    ...stamps,
    engineerChecks,
    offlineChecks: [],
  };
}

const stamps = (created: string, published: string) => ({
  createdBy: 'engineer',
  createdAt: created,
  publishedBy: 'engineer',
  publishedAt: published,
  updatedBy: 'engineer',
  updatedAt: published,
});

const phrase = (text: string) => ({ kind: 'phrase', text });
const on = (device: string, channel = 1) => ({ kind: 'device', device, command: 'on', channel });
const off = (device: string, channel = 1) => ({ kind: 'device', device, command: 'off', channel });
const wait = (seconds: number) => ({ kind: 'delay', seconds });
const when = (device: string, property: string, value: string, join?: string) => ({
  kind: 'device',
  device,
  property,
  operator: 'eq',
  value,
  channel: 1,
  ...(join ? { join } : {}),
});
const say = (text: string, target = 'all') => ({ kind: 'speaker', mode: 'say', target, text });

// Настройки выключателей: «Применять при наладке» отмечены явно.
const ACCENT_LIGHT = {
  params: { lightMode: 'fast_response', indicatorBrightness: 40 },
  apply: { load: true, lightType: true, lightMode: true, indicatorBrightness: true },
};
const NIGHT_LIGHT = {
  params: { lightType: 'standby', indicatorColor: 'blue' },
  apply: { lightType: true, indicatorColor: true },
};

const t1 = buildTemplate('t1', {
  rooms: [
    ['r1', 'Гостиная'],
    ['r2', 'Холл'],
    ['r3', 'Ванная комната'],
  ],
  devices: [
    { code: 'H1', type: 'head-speaker', room: 'r1' },
    {
      code: 'S1',
      type: 'S',
      model: 'SBDV-00199-white',
      parent: 'H1',
      channels: [
        ['Верхний свет', 'r1'],
        ['Подсветка ниши', 'r1'],
      ],
      ...ACCENT_LIGHT,
    },
    {
      code: 'Ws1',
      type: 'Ws',
      model: 'ELS-ZB',
      parent: 'H1',
      name: 'Протечка под ванной',
      room: 'r3',
    },
    {
      code: 'Ms1',
      type: 'Ms',
      model: 'SMART-ZB-1002-11-52-IN',
      parent: 'H1',
      name: 'Движение в холле',
      room: 'r2',
    },
    {
      code: 'S2',
      type: 'S',
      model: 'SBDV-00196-carbon',
      parent: 'H1',
      name: 'Ночник в холле',
      room: 'r2',
      ...NIGHT_LIGHT,
    },
  ],
  pins: [
    { code: 'H1', x: 52, y: 38 },
    { code: 'S1', x: 31, y: 20 },
    { code: 'Ws1', x: 84, y: 66 },
    { code: 'Ms1', x: 18, y: 72 },
    { code: 'Холл', x: 14, y: 84 },
    {
      code: 'S2',
      x: 26,
      y: 60,
      note: 'S2 — у входной двери, на стороне ручки.\nВысота как у S1, в одной линии с ним по горизонтали.',
    },
  ],
  scenarios: [
    {
      id: 'sc_arrival',
      name: 'Пришёл домой',
      conditions: [phrase('я дома'), when('Ms1', 'motion', 'detected')],
      actions: [on('S2'), wait(3), on('S1', 1)],
    },
    {
      id: 'sc_cinema',
      name: 'Кино',
      conditions: [phrase('режим кино'), phrase('включи кино')],
      actions: [off('S1', 1), wait(2), on('S1', 2)],
    },
    {
      id: 'sc_leak',
      name: 'Вода в ванной',
      conditions: [when('Ws1', 'leak', 'detected')],
      actions: [
        on('S2'),
        { kind: 'push', text: 'Датчик Ws1 обнаружил воду в ванной.' },
        wait(10),
        { kind: 'sms', text: 'Протечка в ванной: проверьте квартиру.' },
      ],
    },
    {
      id: 'sc_night',
      name: 'Ночной обход',
      conditions: [when('Ms1', 'motion', 'detected'), when('S1', 'state', 'off', 'AND')],
      actions: [on('S2'), wait(60), off('S2')],
    },
    {
      id: 'sc_weekday',
      name: 'Будильник по будням',
      conditions: [{ kind: 'weekly', time: '07:00', days: [1, 2, 3, 4, 5] }],
      actions: [
        { kind: 'scenario_status', scenarioId: 'sc_night', status: 'disabled' },
        on('S1', 1),
        say('Пора вставать.'),
      ],
    },
    {
      id: 'sc_evening',
      name: 'Вечер выходного',
      conditions: [phrase('добрый вечер'), { kind: 'datetime', date: '2026-12-26', time: '19:00' }],
      actions: [
        { kind: 'scenario_status', scenarioId: 'sc_night', status: 'enabled' },
        { kind: 'run_scenario', scenarioId: 'sc_cinema' },
        { kind: 'speaker', mode: 'command', target: 'H1', text: 'включи спокойную музыку' },
      ],
    },
  ],
  engineerChecks: [
    {
      id: 'ec1',
      title: 'Каналы S1',
      text: 'Клавиши S1 по очереди: левая — «Верхний свет», правая — «Подсветка ниши».',
      mode: 'offline',
    },
    {
      id: 'ec2',
      title: 'Оповещение о воде',
      text: 'Замкните контакты Ws1: приходят push и SMS из сценария «Вода в ванной».',
      mode: 'online',
    },
    {
      id: 'ec3',
      title: 'Ночник',
      text: 'S2 светит дежурным светом, индикатор синий.',
      mode: 'additional',
    },
  ],
  stamps: stamps('2026-11-02T09:00:00.000Z', '2026-11-10T12:00:00.000Z'),
});

const t2 = buildTemplate('t2', {
  rooms: [
    ['r1', 'Гостиная'],
    ['r2', 'Холл'],
    ['r3', 'Ванная комната'],
    ['r4', 'Детская'],
  ],
  devices: [
    { code: 'H1', type: 'head-speaker', room: 'r1' },
    { code: 'H2', type: 'head-hub', room: 'r2' },
    { code: 'H3', type: 'head-speaker2', room: 'r4' },
    {
      code: 'S1',
      type: 'S',
      model: 'SBDV-00200-carbon',
      parent: 'H1',
      channels: [
        ['Люстра', 'r1'],
        ['Торшер', 'r1'],
      ],
      ...ACCENT_LIGHT,
    },
    {
      code: 'Ws1',
      type: 'Ws',
      model: 'SBDV-00154',
      parent: 'H2',
      name: 'Вода у стиральной',
      room: 'r3',
    },
    {
      code: 'Ms1',
      type: 'Ms',
      model: 'SBDV-00029',
      parent: 'H2',
      name: 'Движение у входа',
      room: 'r2',
    },
    {
      code: 'S2',
      type: 'S',
      model: 'SBDV-00197-white',
      parent: 'H3',
      name: 'Свет в детской',
      room: 'r4',
      ...NIGHT_LIGHT,
    },
  ],
  pins: [
    { code: 'H1', x: 44, y: 30 },
    { code: 'H2', x: 20, y: 66 },
    { code: 'H3', x: 76, y: 22 },
    { code: 'S1', x: 36, y: 14 },
    { code: 'Ws1', x: 86, y: 74 },
    { code: 'Ms1', x: 12, y: 80 },
    { code: 'Детская', x: 70, y: 40 },
    { code: 'S2', x: 64, y: 30, note: 'S2 — справа от двери детской, на высоте 90 см.' },
  ],
  scenarios: [
    {
      id: 'sc_guests',
      name: 'Гости',
      conditions: [phrase('встречаем гостей')],
      actions: [on('S1', 1), wait(2), on('S1', 2)],
    },
    {
      id: 'sc_kids',
      name: 'Сказка на ночь',
      conditions: [phrase('сказка на ночь')],
      actions: [on('S2'), say('Свет в детской приглушён.', 'H3')],
    },
    {
      id: 'sc_leak',
      name: 'Вода у стиральной',
      conditions: [when('Ws1', 'leak', 'detected'), when('Ms1', 'motion', 'detected')],
      actions: [{ kind: 'push', text: 'Вода у стиральной машины.' }, say('Проверьте ванную.')],
    },
  ],
  engineerChecks: [
    {
      id: 'ec1',
      title: 'Три головных устройства',
      text: 'H1, H2 и H3 видят свои устройства; голосом S2 управляет колонка детской.',
      mode: 'offline',
    },
    {
      id: 'ec2',
      title: 'Вода у стиральной',
      text: 'Замкните контакты Ws1: приходит push, колонки говорят предупреждение.',
      mode: 'online',
    },
  ],
  stamps: stamps('2026-11-03T09:00:00.000Z', '2026-11-11T12:00:00.000Z'),
});

export const demoTemplateContent = { t1, t2 };

/** Реестр кодов семей (S.codeLedger прототипа): выданные коды повторно не выдаются. */
// У всех позиций эталонных шаблонов задан positionId, поэтому значения — строки.
export const demoCodeLedger: Record<string, Record<string, string>> = Object.fromEntries(
  Object.entries(demoTemplateContent).map(([family, t]) => [
    family,
    Object.fromEntries(t.positions.map((p) => [p.code, p.positionId as string])),
  ]),
);
