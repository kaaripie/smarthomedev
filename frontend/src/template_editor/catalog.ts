// Чистая модель каталога устройств (перенос proto.js v8.12, стр. 21–36, 93–96).
// Без глобального состояния: каталог создаётся из прикладного DEVICE_CATALOG и передаётся явно.
import { DEVICE_CATALOG } from './device-catalog.ts';
import type {
  DeviceModelDef,
  DeviceTypeDef,
  LogicalDeviceDef,
  RawDeviceCatalog,
  SettingDef,
  SettingValue,
  VisibleWhen,
} from './device-catalog.ts';

/** Скомпилированная настройка модели (compileSetting). */
export interface CompiledSetting {
  key: string;
  name: string;
  unit: string;
  visibleWhen: VisibleWhen | null;
  type: 'number' | 'select';
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  labels?: Record<string, string>;
  value: SettingValue;
}

/** Модель скомпилированного каталога. */
export interface CatalogModel {
  id: string;
  cat: string;
  typeId: string;
  name: string;
  brand: string;
  article: string;
  variant: string;
  protocols: string[];
  protocol: string | undefined;
  supports: string[] | undefined;
  headKind: string | undefined;
  channels: number;
  logicalDevices: LogicalDeviceDef[];
  params: CompiledSetting[];
  review: boolean;
  disabled: boolean;
}

/** Тип позиции шаблона ('head-{modelId}' или typeId). */
export interface PositionType {
  name: string;
  category: string;
  model?: string;
  typeId: string;
  prefix: string;
  empty?: boolean;
}

export interface Catalog {
  version: string;
  issues: string[];
  models: CatalogModel[];
  positionTypes: Record<string, PositionType>;
  deviceTypes: Map<string, DeviceTypeDef>;
  settingDefs: Map<string, SettingDef>;
  byId: Map<string, CatalogModel>;
}

/** Позиция в функциях каталога: достаточно типа и модели. */
type Typed = { type?: string; model?: string } | null | undefined;

export const PROTOCOL_NAMES: Readonly<Record<string, string>> = Object.freeze({
  zigbee: 'Zigbee',
  'matter-wifi': 'Matter over Wi-Fi',
  wifi: 'Wi-Fi',
});

/** Подпись протокола (protocolName). */
export function protocolName(id: string) {
  return PROTOCOL_NAMES[id] || id || '';
}

/** Плоское описание настройки, с которым работают редактор и наладка (compileSetting). */
export function compileSetting(s: SettingDef): CompiledSetting {
  const opts =
    s.valueType === 'boolean'
      ? [
          { id: 'yes', label: 'Да' },
          { id: 'no', label: 'Нет' },
        ]
      : s.options || [];
  const base = {
    key: s.id,
    name: s.name,
    unit: s.unit || '',
    visibleWhen: s.visibleWhen || null,
  };
  if (s.valueType === 'number') {
    return { ...base, type: 'number', min: s.min, max: s.max, step: s.step, value: s.default };
  }
  return {
    ...base,
    type: 'select',
    options: opts.map((o) => o.id),
    labels: Object.fromEntries(opts.map((o) => [o.id, o.label])),
    value: s.valueType === 'boolean' ? (s.default ? 'yes' : 'no') : s.default,
  };
}

/** Проверка правил каталога (validateCatalog). Тексты — как в прототипе. */
export function validateCatalog(raw: RawDeviceCatalog) {
  const issues: string[] = [];
  const types = new Map(raw.deviceTypes.map((t) => [t.id, t]));
  const defs = new Map(raw.settings.map((s) => [s.id, s]));
  for (const m of raw.models) {
    const t = types.get(m.typeId);
    if (!t) {
      issues.push('Модель ' + m.id + ': неизвестный тип ' + m.typeId);
      continue;
    }
    if (!Array.isArray(m.settings)) {
      issues.push('Модель ' + m.id + ': не задан список settings');
      continue;
    }
    if (new Set(m.settings).size !== m.settings.length)
      issues.push('Модель ' + m.id + ': повторы в settings');
    for (const id of m.settings) {
      if (!t.settings.includes(id))
        issues.push('Модель ' + m.id + ': настройка ' + id + ' не входит в тип ' + t.id);
      const dep = defs.get(id)?.visibleWhen?.setting;
      if (dep && !m.settings.includes(dep))
        issues.push('Модель ' + m.id + ': настройка ' + id + ' требует ' + dep);
    }
    if (t.kind === 'head' && m.settings.length)
      issues.push('Модель ' + m.id + ': у головного устройства нет настроек');
  }
  return issues;
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/**
 * Скомпилированный каталог: модели (catalog), типы позиций (positionTypes), карты типов и настроек.
 * Ключ типа позиции: 'head-{modelId}' для головных моделей, typeId — для остальных.
 */
export function createCatalog(raw: RawDeviceCatalog = DEVICE_CATALOG): Catalog {
  const deviceTypes = new Map(raw.deviceTypes.map((t) => [t.id, t]));
  const settingDefs = new Map(raw.settings.map((s) => [s.id, s]));
  const models = raw.models.map((m: DeviceModelDef): CatalogModel => {
    const t = deviceTypes.get(m.typeId)!;
    const head = t.kind === 'head';
    const own = Array.isArray(m.settings) ? m.settings : t.settings;
    return {
      id: m.id,
      cat: t.behavior,
      typeId: t.id,
      name: m.name,
      brand: m.vendor,
      article: m.article || '',
      variant: m.variant || '',
      protocols: m.protocols,
      protocol: head ? undefined : m.protocols[0],
      supports: head ? m.protocols : undefined,
      headKind: m.headKind,
      channels: m.logicalDevices.length,
      logicalDevices: m.logicalDevices,
      params: t.settings
        .filter((id) => own.includes(id))
        .map((id) => compileSetting(settingDefs.get(id)!)),
      review: m.status === 'review',
      disabled: m.status === 'disabled',
    };
  });
  const positionTypes: Record<string, PositionType> = {};
  for (const m of models) {
    const t = deviceTypes.get(m.typeId)!;
    if (t.kind === 'head' && !m.disabled)
      positionTypes['head-' + m.id] = {
        name: m.name,
        category: 'head',
        model: m.id,
        typeId: t.id,
        prefix: t.codePrefix,
      };
  }
  for (const t of raw.deviceTypes)
    if (t.kind !== 'head')
      positionTypes[t.id] = {
        name: t.name,
        category: t.behavior,
        typeId: t.id,
        prefix: t.codePrefix,
        empty: !models.some((m) => m.typeId === t.id && !m.disabled),
      };
  const byId = new Map(models.map((m) => [m.id, m]));
  return deepFreeze({
    version: raw.catalogVersion,
    issues: validateCatalog(raw),
    models,
    positionTypes,
    deviceTypes,
    settingDefs,
    byId,
  });
}

let defaultCatalog: Catalog | undefined;
/** Каталог v8.12 по умолчанию (лениво, один экземпляр). */
export function catalogV812() {
  return (defaultCatalog ||= createCatalog(DEVICE_CATALOG));
}

export const model = (cat: Catalog, id: string | undefined) => cat.byId.get(id as string);

/** Умолчания настроек модели (defaults). */
export function defaults(cat: Catalog, id: string | undefined): Record<string, SettingValue> {
  return Object.fromEntries((model(cat, id)?.params || []).map((q) => [q.key, q.value]));
}

const positionType = (cat: Catalog, p: Typed): PositionType | undefined =>
  cat.positionTypes[p?.type as string];
export const categoryOf = (cat: Catalog, p: Typed) => positionType(cat, p)?.category || '';
export const isHead = (cat: Catalog, p: Typed) => categoryOf(cat, p) === 'head';
export const typeName = (cat: Catalog, p: Typed) => positionType(cat, p)?.name || 'Неизвестный тип';
export const typeMeta = (cat: Catalog, p: Typed) =>
  cat.deviceTypes.get(positionType(cat, p)?.typeId as string);

/** Ключ типа позиции, которому соответствует модель (positionTypeForModel). */
export function positionTypeForModel(m: CatalogModel | null | undefined) {
  return !m ? '' : m.cat === 'head' ? 'head-' + m.id : m.typeId;
}

/** Подпись значения настройки (settingLabel). */
export function settingLabel(q: CompiledSetting, v: SettingValue) {
  return q.type === 'select'
    ? (q.labels?.[String(v)] ?? v)
    : String(v) + (q.unit ? ' ' + q.unit : '');
}

/**
 * Опции селекта «Тип позиции» диалога «Добавить устройство» (newTypeOptions).
 * Группы: «Головные устройства (тип и модель)», «Устройства (тип → модель)».
 */
export function newTypeGroups(cat: Catalog) {
  const entries = Object.entries(cat.positionTypes);
  const opt = ([key, t]: [string, PositionType]) => ({
    value: key,
    label: t.name + (t.empty ? ' — нет разрешённых моделей' : ''),
    disabled: !!t.empty,
  });
  return [
    {
      label: 'Головные устройства (тип и модель)',
      options: entries.filter(([, t]) => t.category === 'head').map(opt),
    },
    {
      label: 'Устройства (тип → модель)',
      options: entries.filter(([, t]) => t.category !== 'head').map(opt),
    },
  ];
}
