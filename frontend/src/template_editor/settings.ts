// Индивидуальные настройки устройства и пул наладки (proto.js стр. 960–972, 347, 357).
// Хранение как в прототипе: одноканальное — p.params + p.apply; многоканальное —
// p.channels[i].settings + p.channels[i].apply. Значения — идентификаторы каталога.
import type { Catalog, CompiledSetting } from './catalog.ts';
import type { Position, PositionChannel, SettingValue, Template } from '../types/domain.ts';
import type { ChanneledPosition } from './compatibility.ts';
import { model, isHead, settingLabel } from './catalog.ts';
import { channelLabel, endpoint, ensureChannels, physicalChannels } from './compatibility.ts';

export const SETTINGS_TEXT = Object.freeze({
  tabMain: 'Основное',
  tabIndividual: 'Индивидуальные настройки',
  intro:
    'Отметьте настройки, которые наладчик должен применить к устройству, и задайте их значения. Неотмеченные настройки остаются по умолчанию и в пул наладки не попадают.',
  applyLabel: 'Применять при наладке',
});

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));

/** Настройки модели (у головных — нет). */
export function deviceSettingParams(cat: Catalog, p: Position) {
  return p && !isHead(cat, p) ? model(cat, p.model)?.params || [] : [];
}
export function settingStore(
  cat: Catalog,
  p: Position,
  index: number,
): Position | PositionChannel | undefined {
  if (physicalChannels(cat, p) < 2) return p;
  const ch = (ensureChannels(cat, p) as ChanneledPosition).channels;
  return ch.find((c) => Number(c.index) === index) || ch[index - 1];
}
export function settingValue(cat: Catalog, p: Position, index: number, q: CompiledSetting) {
  const s = settingStore(cat, p, index);
  const src: Record<string, SettingValue> | undefined =
    physicalChannels(cat, p) > 1
      ? (s as PositionChannel | undefined)?.settings
      : (s as Position | undefined)?.params;
  return src?.[q.key] ?? q.value;
}
export function settingApplied(cat: Catalog, p: Position, index: number, q: CompiledSetting) {
  return !!settingStore(cat, p, index)?.apply?.[q.key];
}
/** Зависимая настройка видна, только если значение управляющей ∈ visibleWhen.in. */
export function settingVisible(cat: Catalog, p: Position, index: number, q: CompiledSetting) {
  const w = q.visibleWhen;
  if (!w) return true;
  const dep = (model(cat, p.model)?.params || []).find((x) => x.key === w.setting);
  return !!dep && w.in.includes(settingValue(cat, p, index, dep));
}

/**
 * Строки вкладки «Индивидуальные настройки» (settingRowsHTML): только видимые, порядок типа.
 * Контрол неактивен, пока снят чекбокс «Применять при наладке».
 */
export function settingRows(cat: Catalog, p: Position, index: number) {
  return deviceSettingParams(cat, p)
    .filter((q) => settingVisible(cat, p, index, q))
    .map((q) => {
      const on = settingApplied(cat, p, index, q);
      return {
        key: q.key,
        label: q.name + (q.unit ? ', ' + q.unit : ''),
        type: q.type,
        on,
        value: settingValue(cat, p, index, q),
        options:
          q.type === 'select'
            ? q.options!.map((o) => ({ value: o, label: q.labels?.[o] || o }))
            : null,
        min: q.min,
        max: q.max,
        step: q.step,
      };
    });
}

/**
 * Изменение настройки логического устройства key ('S1' или 'S1~2'):
 * { apply?: boolean, value?: string|number } — number приводится к числу (как stashDevice).
 * Возвращает новый draft; головное и неизвестная настройка — без изменений.
 */
export function updateSetting(
  cat: Catalog,
  t: Template,
  key: string,
  settingKey: string,
  { apply, value }: { apply?: boolean; value?: SettingValue },
) {
  const ep = endpoint(cat, t, key);
  if (!ep || isHead(cat, ep.physical)) return t;
  const q = deviceSettingParams(cat, ep.physical).find((x) => x.key === settingKey);
  if (!q) return t;
  const multi = physicalChannels(cat, ep.physical) > 1;
  const p = clone(multi ? ensureChannels(cat, ep.physical) : ep.physical);
  const target: Position | PositionChannel = multi ? p.channels![ep.index - 1] : p;
  const store: Record<string, SettingValue> = multi
    ? ((target as PositionChannel).settings ||= {})
    : ((target as Position).params ||= {});
  target.apply ||= {};
  if (value !== undefined) store[q.key] = q.type === 'number' ? +value : value;
  if (apply === true) target.apply[q.key] = true;
  if (apply === false) delete target.apply[q.key];
  const next = { ...t, positions: t.positions.map((x) => (x.code === p.code ? p : x)) };
  return JSON.stringify(next) === JSON.stringify(t) ? t : next;
}

/** Отмеченные и видимые настройки по каналам с подписями значений (deviceSettingsList). */
export function deviceSettingsList(cat: Catalog, p: Position) {
  const defs = deviceSettingParams(cat, p);
  if (!defs.length) return [];
  const row = (i: number) =>
    defs
      .filter((q) => settingApplied(cat, p, i, q) && settingVisible(cat, p, i, q))
      .map((q) => ({
        key: q.key,
        name: q.name,
        value: settingLabel(q, settingValue(cat, p, i, q)),
      }));
  const n = physicalChannels(cat, p);
  if (n > 1)
    return Array.from({ length: n }, (_, i) => ({
      label: channelLabel(cat, p, i + 1),
      values: row(i + 1),
    })).filter((r) => r.values.length);
  const v = row(1);
  return v.length ? [{ label: '', values: v }] : [];
}
export const hasDeviceSettings = (cat: Catalog, p: Position) =>
  deviceSettingsList(cat, p).length > 0;
export const settingsHash = (cat: Catalog, p: Position) =>
  JSON.stringify(deviceSettingsList(cat, p).map((r) => r.values.map((v) => v.key + '=' + v.value)));
export const settingsSummary = (cat: Catalog, p: Position) =>
  deviceSettingsList(cat, p)
    .map(
      (r) =>
        (r.label ? r.label + ': ' : '') + r.values.map((v) => v.name + ' — ' + v.value).join(', '),
    )
    .join('; ');
