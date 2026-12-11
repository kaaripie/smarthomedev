// Каталог устройств ЛК интегратора (согласованный состав v8.12): типы, модели, настройки.
// Прикладной справочник, а не копия исходного документа: только поля, которые читают
// catalog.ts (createCatalog/validateCatalog), compatibility.ts и scenarios/catalog.ts.
// Правила (тип задаёт максимум настроек, модель явно перечисляет свои, снятые модели
// остаются со status 'disabled', id неизменяемы) – в validateCatalog и контракте API.
// Модель (id) и артикул (article) – разные поля, у нескольких моделей один артикул.

/** Версия согласованного каталога (getTemplateEditor.catalogVersion). */
export const CATALOG_VERSION = '8.12.0';

import type { SettingValue } from '../types/domain.ts';

export type { SettingValue };
export interface SettingOption {
  id: string;
  label: string;
}
export interface VisibleWhen {
  setting: string;
  in: SettingValue[];
}
/** Определение настройки каталога (settings[]). */
export interface SettingDef {
  id: string;
  name: string;
  valueType: 'enum' | 'number' | 'boolean';
  options?: SettingOption[];
  default: SettingValue;
  visibleWhen?: VisibleWhen;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}
/** Тип устройства каталога (deviceTypes[]). */
export interface DeviceTypeDef {
  id: string;
  codePrefix: string;
  name: string;
  shortName: string;
  kind: string;
  behavior: string;
  settings: string[];
  logicalNameTemplate: string | null;
}
export interface LogicalDeviceDef {
  index: number;
  label: string;
  short: string;
}
export type ModelStatus = 'allowed' | 'review' | 'disabled';
/** Модель устройства каталога (models[]). */
export interface DeviceModelDef {
  id: string;
  typeId: string;
  name: string;
  vendor: string;
  article: string;
  variant: string;
  protocols: string[];
  logicalDevices: LogicalDeviceDef[];
  settings: string[];
  status: ModelStatus;
  headKind?: string;
}
/** Исходный каталог (вход createCatalog / createDeviceCatalog). */
export interface RawDeviceCatalog {
  catalogVersion: string;
  settings: SettingDef[];
  deviceTypes: DeviceTypeDef[];
  models: DeviceModelDef[];
}

const choice = (
  id: string,
  name: string,
  options: Array<[string, string]>,
  value: string,
  visibleWhen?: VisibleWhen,
): SettingDef => ({
  id,
  name,
  valueType: 'enum',
  options: options.map(([option, label]) => ({ id: option, label })),
  default: value,
  ...(visibleWhen ? { visibleWhen } : {}),
});
const number = (
  id: string,
  name: string,
  range: { min: number; max: number; step: number; unit: string },
  value: number,
): SettingDef => ({
  id,
  name,
  valueType: 'number',
  ...range,
  default: value,
});
const flag = (id: string, name: string, value: boolean): SettingDef => ({
  id,
  name,
  valueType: 'boolean',
  default: value,
});

const SETTINGS: SettingDef[] = [
  choice(
    'powerRestore',
    'Если питание пропадёт и появится',
    [
      ['on', 'Включится'],
      ['on_if_was_on', 'Включится, если было включено'],
      ['stay_off', 'Останется выключенным'],
    ],
    'on_if_was_on',
  ),
  choice(
    'load',
    'Что подключено',
    [
      ['light', 'Свет'],
      ['air_conditioner', 'Кондиционер'],
      ['air_purifier', 'Очиститель воздуха'],
      ['boiler', 'Котёл'],
      ['fan', 'Вентилятор'],
      ['heater', 'Обогреватель'],
      ['floor_heating', 'Тёплый пол'],
      ['humidifier', 'Увлажнитель воздуха'],
      ['kettle', 'Чайник'],
      ['tv', 'Телевизор'],
      ['socket', 'Розетка'],
    ],
    'light',
  ),
  choice(
    'lightType',
    'Тип света',
    [
      ['main', 'Основной'],
      ['standby', 'Дежурный'],
    ],
    'main',
    { setting: 'load', in: ['light'] },
  ),
  choice(
    'lightMode',
    'Режим работы света',
    [
      ['anti_flicker', 'Антимерцание'],
      ['fast_response', 'Быстрая реакция'],
      ['fast_response_indicator', 'Быстрая реакция и индикатор'],
    ],
    'anti_flicker',
  ),
  choice(
    'indicatorColor',
    'Цвет индикатора',
    [
      ['white', 'Белый'],
      ['blue', 'Синий'],
      ['green', 'Зелёный'],
      ['red', 'Красный'],
      ['yellow', 'Жёлтый'],
    ],
    'white',
  ),
  number(
    'indicatorBrightness',
    'Яркость индикатора',
    { min: 0, max: 100, step: 1, unit: '%' },
    100,
  ),
  number('currentLimit', 'Предельная сила тока', { min: 0.1, max: 16, step: 0.1, unit: 'А' }, 16),
  number('voltageLimit', 'Предельное напряжение', { min: 230, max: 260, step: 1, unit: 'В' }, 253),
  flag('autoRestore', 'Восстановить работу после срабатывания защиты', false),
  number('socketIndicator', 'Индикатор', { min: 0, max: 100, step: 1, unit: '%' }, 100),
  number('minBrightness', 'Нижний порог яркости', { min: 5, max: 50, step: 1, unit: '%' }, 15),
  choice(
    'presenceSensitivity',
    'Чувствительность',
    [
      ['low', 'Низкая'],
      ['medium', 'Средняя'],
      ['high', 'Высокая'],
    ],
    'medium',
  ),
];

const type = (
  id: string,
  name: string,
  shortName: string,
  kind: string,
  behavior: string,
  settings: string[],
  logicalNameTemplate: string | null = null,
): DeviceTypeDef => ({
  id,
  codePrefix: id,
  name,
  shortName,
  kind,
  behavior,
  settings,
  logicalNameTemplate,
});

const DEVICE_TYPES = [
  type('H', 'Головное устройство (колонка или хаб)', 'головное устройство', 'head', 'head', []),
  type('P', 'Розетка', 'розетка', 'executor', 'relay', [
    'currentLimit',
    'voltageLimit',
    'autoRestore',
    'socketIndicator',
    'load',
    'lightType',
  ]),
  type('R', 'Реле', 'реле', 'executor', 'relay', [], 'Нагрузка — {label}'),
  type(
    'S',
    'Выключатель',
    'выключатель',
    'executor',
    'switch',
    ['powerRestore', 'load', 'lightType', 'lightMode', 'indicatorColor', 'indicatorBrightness'],
    'Свет — {label}',
  ),
  type(
    'CC',
    'Модуль сухих контактов',
    'модуль сухих контактов',
    'executor',
    'relay',
    [],
    'Контакт — {label}',
  ),
  type('D', 'Диммер освещения', 'диммер', 'executor', 'relay', ['minBrightness'], 'Свет — {label}'),
  type('M', 'Электрокарниз', 'электрокарниз', 'executor', 'relay', []),
  type('TR', 'Терморегулятор радиатора', 'терморегулятор', 'executor', 'climate', []),
  type('TF', 'Термостат тёплого пола', 'термостат', 'executor', 'climate', []),
  type('W', 'Блок управления СЗОП', 'блок СЗОП', 'sensor', 'leak', []),
  type('G', 'Шлюз кондиционера', 'шлюз кондиционера', 'executor', 'relay', []),
  type('Ws', 'Датчик протечки', 'датчик протечки', 'sensor', 'leak', []),
  type('Ms', 'Датчик движения', 'датчик движения', 'sensor', 'motion', []),
  type('Ps', 'Датчик присутствия', 'датчик присутствия', 'sensor', 'motion', [
    'presenceSensitivity',
  ]),
  type('Ds', 'Датчик открытия', 'датчик открытия', 'sensor', 'door', []),
  type('Ts', 'Датчик температуры', 'датчик температуры', 'sensor', 'climate', []),
  type(
    'THs',
    'Датчик температуры и влажности',
    'датчик температуры и влажности',
    'sensor',
    'climate',
    [],
  ),
];

// Логические устройства модели: [подпись, короткая подпись]; номер – по порядку.
const ONE: Array<[string, string]> = [['Канал', 'канал 1']];
const KEY: Array<[string, string]> = [['Клавиша', 'клавиша']];
const KEYS_2: Array<[string, string]> = [
  ['Левая клавиша', 'левая'],
  ['Правая клавиша', 'правая'],
];
const CHANNELS_2: Array<[string, string]> = [
  ['1-й канал', 'канал 1'],
  ['2-й канал', 'канал 2'],
];
const INPUTS_3: Array<[string, string]> = [
  ['Вход 1', 'вход 1'],
  ['Вход 2', 'вход 2'],
  ['Вход 3', 'вход 3'],
];
const SPEAKER: Array<[string, string]> = [['Колонка', 'колонка']];
const HUB: Array<[string, string]> = [['Хаб', 'хаб']];

const typeSettings = new Map(DEVICE_TYPES.map((t) => [t.id, t.settings]));

/**
 * Модель: по умолчанию поддерживает все настройки своего типа (settings можно сузить),
 * status 'allowed' | 'review' | 'disabled', headKind – только у головных.
 */
const device = (
  id: string,
  typeId: string,
  name: string,
  vendor: string,
  article: string,
  variant: string,
  protocols: string[],
  channels: Array<[string, string]>,
  extra: { settings?: string[]; status?: ModelStatus; headKind?: string } = {},
): DeviceModelDef => ({
  id,
  typeId,
  name,
  vendor,
  article,
  variant,
  protocols,
  logicalDevices: channels.map(([label, short], i) => ({ index: i + 1, label, short })),
  settings: extra.settings || [...typeSettings.get(typeId)!],
  status: extra.status || 'allowed',
  ...(extra.headKind ? { headKind: extra.headKind } : {}),
});

const MODELS: DeviceModelDef[] = [
  device('speaker', 'H', 'Колонка SberBoom Home', 'Sber', '', '', ['zigbee'], SPEAKER, {
    headKind: 'speaker',
  }),
  device(
    'speaker2',
    'H',
    'Колонка СберБум 2.0',
    'Sber',
    '',
    '',
    ['zigbee', 'matter-wifi'],
    SPEAKER,
    { headKind: 'speaker' },
  ),
  device('hub', 'H', 'Умный хаб Sber', 'Sber', '', '', ['zigbee'], HUB, { headKind: 'hub' }),
  device(
    'SBDV-00202-white',
    'P',
    'Умная розетка встраиваемая AtlasDesign Smart, белый',
    'Sber',
    'SBDV-00202',
    'белый',
    ['zigbee'],
    ONE,
  ),
  device(
    'SBDV-00202-carbon',
    'P',
    'Умная розетка встраиваемая AtlasDesign Smart, карбон',
    'Sber',
    'SBDV-00202',
    'карбон',
    ['zigbee'],
    ONE,
  ),
  device(
    'SBDV-00301',
    'R',
    'Умное реле Sber, одноканальное',
    'Sber',
    'SBDV-00301',
    '',
    ['zigbee'],
    ONE,
  ),
  device(
    'SBDV-00302',
    'R',
    'Умное реле Sber, двухканальное',
    'Sber',
    'SBDV-00302',
    '',
    ['zigbee'],
    CHANNELS_2,
  ),
  device(
    'SBDV-00197-white',
    'S',
    'Умный выключатель 1-к AtlasDesign Smart, с опц. нейтралью, белый',
    'Sber',
    'SBDV-00197',
    'белый',
    ['zigbee'],
    KEY,
  ),
  device(
    'SBDV-00197-carbon',
    'S',
    'Умный выключатель 1-к AtlasDesign Smart, с опц. нейтралью, карбон',
    'Sber',
    'SBDV-00197',
    'карбон',
    ['zigbee'],
    KEY,
  ),
  device(
    'SBDV-00200-white',
    'S',
    'Умный выключатель 2-к AtlasDesign Smart, с опц. нейтралью, белый',
    'Sber',
    'SBDV-00200',
    'белый',
    ['zigbee'],
    KEYS_2,
  ),
  device(
    'SBDV-00200-carbon',
    'S',
    'Умный выключатель 2-к AtlasDesign Smart, с опц. нейтралью, карбон',
    'Sber',
    'SBDV-00200',
    'карбон',
    ['zigbee'],
    KEYS_2,
  ),
  device(
    'SBDV-00196-white',
    'S',
    'Умный выключатель 1-к AtlasDesign Smart, с обязательной нейтралью, белый',
    'Sber',
    'SBDV-00196',
    'белый',
    ['zigbee'],
    KEY,
  ),
  device(
    'SBDV-00196-carbon',
    'S',
    'Умный выключатель 1-к AtlasDesign Smart, с обязательной нейтралью, карбон',
    'Sber',
    'SBDV-00196',
    'карбон',
    ['zigbee'],
    KEY,
  ),
  device(
    'SBDV-00199-white',
    'S',
    'Умный выключатель 2-к AtlasDesign Smart, с обязательной нейтралью, белый',
    'Sber',
    'SBDV-00199',
    'белый',
    ['zigbee'],
    KEYS_2,
  ),
  device(
    'SBDV-00199-carbon',
    'S',
    'Умный выключатель 2-к AtlasDesign Smart, с обязательной нейтралью, карбон',
    'Sber',
    'SBDV-00199',
    'карбон',
    ['zigbee'],
    KEYS_2,
  ),
  device(
    'JetHome-WS7',
    'CC',
    '3-к модуль дискретных входов с батарейным питанием JetHome WS7',
    'JetHome',
    'JetHome WS7',
    '',
    ['zigbee'],
    INPUTS_3,
  ),
  device(
    'SMART-TRIAC-601-72-PD-IN',
    'D',
    'Диммер 1-к в подрозетник Arlight SMART-TRIAC-601-72-PD-IN',
    'Arlight',
    'SMART-TRIAC-601-72-PD-IN',
    '',
    ['zigbee'],
    ONE,
  ),
  device(
    'SMART-PWM-101-72-DIM-PD-IN',
    'D',
    'Диммер 1-к Arlight, в подрозетник',
    'Arlight',
    'SMART-PWM-101-72-DIM-PD-IN',
    '',
    ['zigbee'],
    ONE,
    { status: 'disabled' },
  ),
  device(
    'Dauerhaft-Air-Z',
    'M',
    'Телескопический карниз с электроприводом Dauerhaft Air-Z',
    'Dauerhaft',
    'Dauerhaft Air-Z',
    '',
    ['zigbee'],
    ONE,
  ),
  device(
    'SBDV-00185',
    'TR',
    'Умный терморегулятор Sber',
    'Sber',
    'SBDV-00185',
    '',
    ['zigbee'],
    ONE,
  ),
  device(
    'SBDV-00205-white',
    'TF',
    'Умный термостат AtlasDesign Smart, белый',
    'Sber',
    'SBDV-00205',
    'белый',
    ['zigbee'],
    ONE,
  ),
  device(
    'SBDV-00205-carbon',
    'TF',
    'Умный термостат AtlasDesign Smart, карбон',
    'Sber',
    'SBDV-00205',
    'карбон',
    ['zigbee'],
    ONE,
  ),
  device(
    'ELPC-ZB',
    'W',
    'Контроллер Ensystec Leak Protect Zigbee',
    'Ensystec',
    'ELPC-ZB',
    '',
    ['zigbee'],
    ONE,
  ),
  device(
    'xx-1-ZB-S',
    'G',
    'Шлюз для управления кондиционером Onocom xx-1-ZB-S',
    'Onocom',
    'xx-1-ZB-S',
    '',
    ['zigbee'],
    ONE,
  ),
  device(
    'SBDV-00154',
    'Ws',
    'Умный датчик протечки Sber',
    'Sber',
    'SBDV-00154',
    '',
    ['zigbee'],
    ONE,
  ),
  device(
    'ELS-ZB',
    'Ws',
    'Датчик протечки воды Ensystec Leak Sensor Zigbee (RAL 9005, Без батареек)',
    'Ensystec',
    'ELS-ZB',
    '',
    ['zigbee'],
    ONE,
  ),
  device(
    'SBDV-00029',
    'Ms',
    'Умный датчик движения Sber',
    'Sber',
    'SBDV-00029',
    '',
    ['zigbee'],
    ONE,
  ),
  device(
    'SMART-ZB-1002-11-52-IN',
    'Ms',
    'Датчик движения Arlight потолочный',
    'Arlight',
    'SMART-ZB-1002-11-52-IN',
    '',
    ['zigbee'],
    ONE,
  ),
  device(
    'SBDV-00030',
    'Ds',
    'Умный датчик открытия Sber',
    'Sber',
    'SBDV-00030',
    '',
    ['zigbee'],
    ONE,
  ),
  device(
    'SBDV-00079',
    'THs',
    'Умный датчик температуры и влажности Sber',
    'Sber',
    'SBDV-00079',
    '',
    ['zigbee'],
    ONE,
  ),
];

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) deepFreeze(item);
  }
  return value;
}

/** Источник для createCatalog (template_editor) и createDeviceCatalog (scenarios). */
export const DEVICE_CATALOG: RawDeviceCatalog = deepFreeze({
  catalogVersion: CATALOG_VERSION,
  settings: SETTINGS,
  deviceTypes: DEVICE_TYPES,
  models: MODELS,
});
