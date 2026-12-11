// Адаптер каталога устройств для логики сценариев.
// Источник правил: прототип v8.12 — catalog/positionTypes/model/categoryOf/
// physicalChannels/channelLabel (ref/proto.js). Каталог (DEVICE_CATALOG,
// template_editor/device-catalog.ts) передаётся снаружи: модуль сценариев не владеет справочником.

import type {
  DeviceModelDef,
  DeviceTypeDef,
  RawDeviceCatalog,
} from '../template_editor/device-catalog.ts';

/** Позиция шаблона в той мере, в какой её читает адаптер. */
export type CatalogPositionRef = { type?: string; model?: string } | null | undefined;

export interface PositionTypeInfo {
  category: string;
  model?: string;
  typeId: string;
}

export type DeviceCatalogAdapter = ReturnType<typeof createDeviceCatalog>;

/**
 * @param source DEVICE_CATALOG
 */
export function createDeviceCatalog(
  source: Pick<RawDeviceCatalog, 'deviceTypes' | 'models'> | null | undefined,
) {
  const types = new Map<string, DeviceTypeDef>((source?.deviceTypes || []).map((t) => [t.id, t]));
  const models = new Map<string, DeviceModelDef>((source?.models || []).map((m) => [m.id, m]));
  const positionTypes: Record<string, PositionTypeInfo> = {};
  // Порядок как в прототипе: сначала головы (только неснятые модели), затем типы.
  for (const m of models.values()) {
    const t = types.get(m.typeId);
    if (t?.kind === 'head' && m.status !== 'disabled')
      positionTypes['head-' + m.id] = { category: 'head', model: m.id, typeId: t.id };
  }
  for (const t of types.values())
    if (t.kind !== 'head') positionTypes[t.id] = { category: t.behavior, typeId: t.id };

  const model = (id: string | undefined) => models.get(id as string);
  return {
    model,
    /** Поведение позиции: head | switch | relay | motion | leak | door | climate | '' */
    categoryOf: (p: CatalogPositionRef) => positionTypes[p?.type as string]?.category || '',
    /** Число логических каналов физического устройства (минимум 1). */
    physicalChannels: (p: CatalogPositionRef) => model(p?.model)?.logicalDevices?.length || 1,
    channelLabel: (p: CatalogPositionRef, n: number) =>
      model(p?.model)?.logicalDevices?.[n - 1]?.label || n + '-й канал',
    headKind: (p: CatalogPositionRef) => model(p?.model)?.headKind,
  };
}
