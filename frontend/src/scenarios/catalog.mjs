// Адаптер каталога устройств для логики сценариев.
// Источник правил: прототип v8.12 — catalog/positionTypes/model/categoryOf/
// physicalChannels/channelLabel (ref/proto.js). Каталог (DEVICE_CATALOG,
// template_editor/device-catalog.mjs) передаётся снаружи: модуль сценариев не владеет справочником.

/**
 * @param {{ deviceTypes: object[], models: object[] }} source DEVICE_CATALOG
 */
export function createDeviceCatalog(source) {
  const types = new Map((source?.deviceTypes || []).map((t) => [t.id, t]));
  const models = new Map((source?.models || []).map((m) => [m.id, m]));
  const positionTypes = {};
  // Порядок как в прототипе: сначала головы (только неснятые модели), затем типы.
  for (const m of models.values()) {
    const t = types.get(m.typeId);
    if (t?.kind === 'head' && m.status !== 'disabled')
      positionTypes['head-' + m.id] = { category: 'head', model: m.id, typeId: t.id };
  }
  for (const t of types.values())
    if (t.kind !== 'head') positionTypes[t.id] = { category: t.behavior, typeId: t.id };

  const model = (id) => models.get(id);
  return {
    model,
    /** Поведение позиции: head | switch | relay | motion | leak | door | climate | '' */
    categoryOf: (p) => positionTypes[p?.type]?.category || '',
    /** Число логических каналов физического устройства (минимум 1). */
    physicalChannels: (p) => model(p?.model)?.logicalDevices?.length || 1,
    channelLabel: (p, n) => model(p?.model)?.logicalDevices?.[n - 1]?.label || n + '-й канал',
    headKind: (p) => model(p?.model)?.headKind,
  };
}
