// Справка моделей для этапа «Устройства» (UC-07/UC-08) поверх каталога v8.12 из области template_editor.
// template_editor/catalog.ts и device-catalog.ts — каталог области template_editor (единый источник).
// при влитии берутся их версии.
import type { CompiledSetting } from '../template_editor/catalog.ts';
import type { Position, PositionChannel, SettingValue } from '../types/domain.ts';
import { catalogV812, settingLabel } from '../template_editor/catalog.ts';

const catalog = () => catalogV812();

export function deviceModel(id: string) {
  const item = catalog().byId.get(id);
  const type = item ? catalog().deviceTypes.get(item.typeId) : null;
  return {
    id,
    name: item?.name || id || 'Устройство',
    type: item?.typeId || '',
    typeName: type?.name || '',
    shortName: type?.shortName || 'устройство',
    behavior: item?.cat || '',
    channels: item?.channels || 1,
    logicalDevices: item?.logicalDevices || [],
    params: item?.params || [],
    logicalNameTemplate: type?.logicalNameTemplate || null,
  };
}

// showDeviceIdentity прототипа: S/N показывается у головных устройств и выключателей.
// Device ID в режиме наладки не показывается.
export function showsSerial(id: string) {
  return ['head', 'switch'].includes(deviceModel(id).behavior);
}

export const physicalChannels = (position: Position) => deviceModel(position?.model).channels;
export const channelKey = (position: Position, n: number) => `${position.code}~${n}`;

export function channelLabel(position: Position, n: number) {
  return deviceModel(position?.model).logicalDevices[n - 1]?.label || `${n}-й канал`;
}

export function channelShort(position: Position, n: number) {
  const m = deviceModel(position?.model);
  const ld = m.logicalDevices[n - 1];
  return `${m.channels}-к ${m.shortName} (${ld?.short || `канал ${n}`})`;
}

export function channelDescription(position: Position, n: number) {
  return channelShort(position, n) + (position.parent ? ` · ${position.parent}` : '');
}

// logicalDefaultName прототипа: «<шаблон типа> — <клавиша>» по каталогу модели.
export function logicalDefaultName(position: Position, n: number) {
  const m = deviceModel(position?.model);
  const ld = m.logicalDevices[n - 1];
  return (m.logicalNameTemplate || 'Устройство — {label}').replace(
    '{label}',
    (ld?.label || `канал ${n}`).toLowerCase(),
  );
}

const nonEmpty = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null);

// Имя канала как в ensureChannels v8.12. Неполный DTO (legacy-позиция без name)
// не даёт «undefined»: берётся имя канала по умолчанию из каталога, разное у каждой клавиши.
function channelName(
  position: Position,
  stored: Partial<PositionChannel> | undefined,
  n: number,
  label: string,
) {
  const own = nonEmpty(stored?.name);
  if (own) return own;
  const base = nonEmpty(position?.name);
  if (!base) return logicalDefaultName(position, n);
  return n === 1 ? base : `${base} · ${label.toLowerCase()}`;
}

// ensureChannels прототипа без мутации снимка шаблона.
export function positionChannels(position: Position) {
  const n = physicalChannels(position);
  if (n < 2) return [];
  const old = Array.isArray(position.channels) ? position.channels : [];
  const params = deviceModel(position.model).params;
  return Array.from({ length: n }, (_, i) => {
    const x: Partial<PositionChannel> =
      old.find((item) => Number(item?.index) === i + 1) || old[i] || {};
    const label = channelLabel(position, i + 1);
    return {
      id: channelKey(position, i + 1),
      index: i + 1,
      name: channelName(position, x, i + 1, label),
      room: String(x.room || position.room || 'r0'),
      settings: Object.fromEntries(
        params.map((q) => [q.key, x.settings?.[q.key] ?? position.params?.[q.key] ?? q.value]),
      ),
      apply: Object.fromEntries(params.filter((q) => x.apply?.[q.key]).map((q) => [q.key, true])),
    };
  });
}

function settingStore(
  position: Position,
  index: number,
):
  | {
      settings?: Record<string, SettingValue>;
      params?: Record<string, SettingValue>;
      apply?: Record<string, boolean>;
    }
  | undefined {
  return physicalChannels(position) > 1 ? positionChannels(position)[index - 1] : position;
}

function settingValue(position: Position, index: number, q: CompiledSetting) {
  const store = settingStore(position, index);
  const source = physicalChannels(position) > 1 ? store?.settings : store?.params;
  return source?.[q.key] ?? q.value;
}

function settingVisible(
  position: Position,
  index: number,
  q: CompiledSetting,
  params: CompiledSetting[],
) {
  const rule = q.visibleWhen;
  if (!rule) return true;
  const dep = params.find((x) => x.key === rule.setting);
  return Boolean(dep) && rule.in.includes(settingValue(position, index, dep!));
}

// deviceSettingsList прототипа: применяемые и видимые настройки, по клавишам для многоканальных.
export function deviceSettingsList(position: Position) {
  const m = deviceModel(position?.model);
  if (!position || m.behavior === 'head' || !m.params.length) return [];
  const row = (index: number) =>
    m.params
      .filter(
        (q) =>
          Boolean(settingStore(position, index)?.apply?.[q.key]) &&
          settingVisible(position, index, q, m.params),
      )
      .map((q) => ({
        key: q.key,
        name: q.name,
        value: settingLabel(q, settingValue(position, index, q)),
      }));
  if (m.channels > 1) {
    return Array.from({ length: m.channels }, (_, i) => ({
      label: channelLabel(position, i + 1),
      values: row(i + 1),
    })).filter((r) => r.values.length);
  }
  const values = row(1);
  return values.length ? [{ label: '', values }] : [];
}

export const hasDeviceSettings = (position: Position) => deviceSettingsList(position).length > 0;

export function settingsHash(position: Position) {
  return JSON.stringify(
    deviceSettingsList(position).map((r) => r.values.map((v) => `${v.key}=${v.value}`)),
  );
}

export function settingsSummary(position: Position) {
  return deviceSettingsList(position)
    .map(
      (r) =>
        (r.label ? `${r.label}: ` : '') + r.values.map((v) => `${v.name} — ${v.value}`).join(', '),
    )
    .join('; ');
}
