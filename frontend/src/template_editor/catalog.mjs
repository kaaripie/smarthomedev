// Чистая модель каталога устройств (перенос proto.js v8.12, стр. 21–36, 93–96).
// Без глобального состояния: каталог создаётся из прикладного DEVICE_CATALOG и передаётся явно.
import { DEVICE_CATALOG } from './device-catalog.mjs';

export const PROTOCOL_NAMES = Object.freeze({
  zigbee: 'Zigbee',
  'matter-wifi': 'Matter over Wi-Fi',
  wifi: 'Wi-Fi',
});

/** Подпись протокола (protocolName). */
export function protocolName(id) {
  return PROTOCOL_NAMES[id] || id || '';
}

/** Плоское описание настройки, с которым работают редактор и наладка (compileSetting). */
export function compileSetting(s) {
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
export function validateCatalog(raw) {
  const issues = [];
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

function deepFreeze(o) {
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
export function createCatalog(raw = DEVICE_CATALOG) {
  const deviceTypes = new Map(raw.deviceTypes.map((t) => [t.id, t]));
  const settingDefs = new Map(raw.settings.map((s) => [s.id, s]));
  const models = raw.models.map((m) => {
    const t = deviceTypes.get(m.typeId);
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
        .map((id) => compileSetting(settingDefs.get(id))),
      review: m.status === 'review',
      disabled: m.status === 'disabled',
    };
  });
  const positionTypes = {};
  for (const m of models) {
    const t = deviceTypes.get(m.typeId);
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

let defaultCatalog;
/** Каталог v8.12 по умолчанию (лениво, один экземпляр). */
export function catalogV812() {
  return (defaultCatalog ||= createCatalog(DEVICE_CATALOG));
}

export const model = (cat, id) => cat.byId.get(id);

/** Умолчания настроек модели (defaults). */
export function defaults(cat, id) {
  return Object.fromEntries((model(cat, id)?.params || []).map((q) => [q.key, q.value]));
}

export const categoryOf = (cat, p) => cat.positionTypes[p?.type]?.category || '';
export const isHead = (cat, p) => categoryOf(cat, p) === 'head';
export const typeName = (cat, p) => cat.positionTypes[p?.type]?.name || 'Неизвестный тип';
export const typeMeta = (cat, p) => cat.deviceTypes.get(cat.positionTypes[p?.type]?.typeId);

/** Ключ типа позиции, которому соответствует модель (positionTypeForModel). */
export function positionTypeForModel(m) {
  return !m ? '' : m.cat === 'head' ? 'head-' + m.id : m.typeId;
}

/** Подпись значения настройки (settingLabel). */
export function settingLabel(q, v) {
  return q.type === 'select' ? (q.labels?.[v] ?? v) : String(v) + (q.unit ? ' ' + q.unit : '');
}

/**
 * Опции селекта «Тип позиции» диалога «Добавить устройство» (newTypeOptions).
 * Группы: «Головные устройства (тип и модель)», «Устройства (тип → модель)».
 */
export function newTypeGroups(cat) {
  const entries = Object.entries(cat.positionTypes);
  const opt = ([key, t]) => ({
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
