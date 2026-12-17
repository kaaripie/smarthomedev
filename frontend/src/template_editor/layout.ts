// Размещение: план, ярлыки, размер, комментарии для монтажников. Р-133: размещение
// опубликованной версии не правится – правки выпускаются новой версией.
// Чистые функции (proto.js стр. 443–484, 996–998). Возвращают новый draft, вход не мутируют.
import type { Catalog } from './catalog.ts';
import type { Pin, Position, Template } from '../types/domain.ts';

/** Шаблон, у которого список ярлыков уже нормализован (черновик редактора). */
type PinnedTemplate = Template & { pins: Pin[] };

import { ensureChannels, physicalChannels, roomName } from './compatibility.ts';

export const PIN_NOTE_MAX = 500;
export const PLAN_IMAGE_MAX = 1024 * 1024;
export const PLAN_IMAGE_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp']);

export const LAYOUT_TEXT = Object.freeze({
  title: 'Схема размещения',
  upload: 'Загрузить план',
  readonlyIntro: 'Размещение, сохранённое в этой версии.',
  // Дословно из прототипа, включая незакрытую скобку.
  intro:
    'Загрузите план помещения (файл до 1 Мб и разместите ярлыки устройств на плане в соответствии с требуемыми местами установки устройств',
  allRooms:
    'Все комнаты с названием уже на плане. «Без комнаты» — системная группа, её ярлык на план не добавляется.',
  noRoomPin: 'Ярлык «Без комнаты» на план не добавляется',
  allRoomsToast: 'Все комнаты уже на плане',
  imageTooBig: 'Изображение до 1 МБ',
  storageFull: 'Хранилище браузера заполнено. Уменьшите изображение плана.',
  planAlt: 'План квартиры',
  planSample: 'Пример плана',
  noteTitle: 'Есть комментарий для монтажников',
  pinSizeTitle: 'Размер ярлыков',
  pinSizeAria: 'Размер всех ярлыков на плане',
  notesTitle: 'Комментарии для монтажников',
  notesIntro:
    'Пояснения к месту установки, которые не показать на схеме: например, точное положение датчика движения или порядок постов в многопостовой рамке. Комментарий добавляется только к выбранным ярлыкам устройств; в документации комплекта он выводится под схемой.',
  notePick: 'Ярлык устройства',
  noteAdd: 'Добавить комментарий',
  noteRemove: 'Удалить комментарий',
  notesAllDone: 'Комментарии добавлены ко всем ярлыкам устройств на схеме.',
  notesNoPins: 'Сначала добавьте на схему ярлыки устройств.',
  noteRemoveConfirm: (code: string) => 'Удалить комментарий к ярлыку ' + code + '?',
  noteAria: (heading: string) => 'Комментарий к ярлыку ' + heading,
  pinAria: (pin: Pin) => 'Переместить ' + pin.code + (pinHasNote(pin) ? ', есть комментарий' : ''),
});

const clamp = (v: number) => Math.max(3, Math.min(97, v));

export const vlab = (t: Pick<Template, 'version'>) => 'v' + t.version;
export const pinHasNote = (p: { note?: unknown } | null | undefined) =>
  typeof p?.note === 'string' && !!p.note.trim();
export const pinSize = (t: Pick<Template, 'pinSize'> | null | undefined) =>
  ['S', 'M', 'L'].includes(t?.pinSize as string) ? (t!.pinSize as string) : 'M';
export const pinPosition = (t: Template, pin: Pin) =>
  (t.positions || []).find((p) => p.code === pin.code);
const pinOrder = (t: Template, pin: Pin) =>
  (t.positions || []).findIndex((p) => p.code === pin.code);

export function pinRooms(cat: Catalog, t: Template, p: Position) {
  const ids =
    physicalChannels(cat, p) > 1 ? ensureChannels(cat, p).channels!.map((c) => c.room) : [p.room];
  return [...new Set(ids.map((id) => roomName(t, id)))].join(', ');
}
export function pinDeviceNames(cat: Catalog, t: Template, p: Position) {
  return physicalChannels(cat, p) > 1
    ? ensureChannels(cat, p)
        .channels!.map((c) => c.name)
        .join(' / ')
    : p.name;
}
export function pinNoteHeading(cat: Catalog, t: Template, pin: Pin) {
  const p = pinPosition(t, pin);
  return p ? pin.code + ' · ' + pinRooms(cat, t, p) : pin.code;
}
/** Ярлыки устройств, у которых открыт комментарий (в т.ч. пустой), в порядке позиций. */
export const notedPins = (t: Template) =>
  (t.pins || [])
    .filter((pin) => pinPosition(t, pin) && typeof pin.note === 'string')
    .sort((a, b) => pinOrder(t, a) - pinOrder(t, b));
/** Ярлыки устройств без комментария — варианты селекта «Ярлык устройства». */
export const freeNotePins = (t: Template) =>
  (t.pins || [])
    .filter((pin) => pinPosition(t, pin) && typeof pin.note !== 'string')
    .sort((a, b) => pinOrder(t, a) - pinOrder(t, b));
export const unpinnedPositions = (t: Template) =>
  (t.positions || []).filter((p) => !(t.pins || []).some((x) => x.code === p.code));
export const unpinnedRooms = (t: Template) =>
  (t.rooms || []).filter((r) => r.id !== 'r0' && !(t.pins || []).some((p) => p.code === r.name));
/** Ярлык комнаты — код длиннее 4 символов (класс .room в прототипе). */
export const isRoomPin = (pin: Pin) => pin.code.length > 4;

export function addDevicePin(t: PinnedTemplate, code: string) {
  if (!t.positions.some((p) => p.code === code) || t.pins.some((p) => p.code === code)) return t;
  return { ...t, pins: [...t.pins, { code, x: 50, y: 50 }] };
}
/** addRoomPin: { draft } или { message } — тост прототипа. */
export function addRoomPin(t: PinnedTemplate, id: string) {
  if (id === 'r0') return { message: LAYOUT_TEXT.noRoomPin };
  const r = unpinnedRooms(t).find((x) => !id || x.id === id);
  if (!r) return { message: LAYOUT_TEXT.allRoomsToast };
  return { draft: { ...t, pins: [...t.pins, { code: r.name, x: 50, y: 50 }] } };
}
export function movePin(t: PinnedTemplate, index: number, x: number, y: number) {
  const pins = t.pins.map((p, i) => (i === index ? { ...p, x: clamp(x), y: clamp(y) } : p));
  return { ...t, pins };
}
const STEP: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
export const isPinKey = (key: string) => key in STEP;
export function nudgePin(t: PinnedTemplate, index: number, key: string) {
  const d = STEP[key];
  const p = t.pins[index];
  return d && p ? movePin(t, index, p.x + d[0], p.y + d[1]) : t;
}
/** Перетаскивание: координаты указателя → проценты плана. */
export const pointerToPercent = (
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
) => ({
  x: ((clientX - rect.left) / rect.width) * 100,
  y: ((clientY - rect.top) / rect.height) * 100,
});
export function setPinSize(t: PinnedTemplate, size: string) {
  if (!['S', 'M', 'L'].includes(size)) return t;
  const next: PinnedTemplate = {
    ...t,
    pins: t.pins.map((p) => {
      const c = { ...p };
      delete c.size;
      return c;
    }),
  };
  if (size === 'M') delete next.pinSize;
  else next.pinSize = size;
  return next;
}

export function addPinNote(t: PinnedTemplate, code: string) {
  const pin = t.pins.find((p) => p.code === code);
  if (!pin || !t.positions.some((p) => p.code === code) || typeof pin.note === 'string') return t;
  return { ...t, pins: t.pins.map((p) => (p === pin ? { ...p, note: '' } : p)) };
}
export function setPinNote(t: PinnedTemplate, code: string, value: unknown) {
  const note = String(value).replace(/\r\n?/g, '\n').slice(0, PIN_NOTE_MAX);
  return { ...t, pins: t.pins.map((p) => (p.code === code ? { ...p, note } : p)) };
}
/** Подтверждение нужно только для непустого комментария. */
export const removePinNoteConfirm = (t: PinnedTemplate, code: string) => {
  const pin = t.pins.find((p) => p.code === code);
  return pinHasNote(pin) ? LAYOUT_TEXT.noteRemoveConfirm(code) : null;
};
export function removePinNote(t: PinnedTemplate, code: string) {
  return {
    ...t,
    pins: t.pins.map((p) => {
      if (p.code !== code) return p;
      const c = { ...p };
      delete c.note;
      return c;
    }),
  };
}
export function stripEmptyPinNotes(t: Template) {
  return {
    ...t,
    pins: (t.pins || []).map((p) => {
      if (typeof p.note !== 'string' || p.note.trim()) return p;
      const c = { ...p };
      delete c.note;
      return c;
    }),
  };
}

/** Проверка файла плана до чтения: { message } или null. */
export function planFileIssue(file: { size: number; type?: string } | null | undefined) {
  if (!file) return { message: '' };
  if (file.size > PLAN_IMAGE_MAX) return { message: LAYOUT_TEXT.imageTooBig };
  // Тип ограничен accept; иной тип молча игнорируется, как в прототипе.
  if (file.type && !PLAN_IMAGE_TYPES.includes(file.type)) return { message: '' };
  return null;
}
/** Серверная проверка data URL плана (тип и размер после base64). */
export function planImageIssue(image: unknown) {
  if (!image) return null;
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(image));
  if (!m) return 'Недопустимый формат плана';
  if (Math.floor((m[2].length * 3) / 4) > PLAN_IMAGE_MAX + 2) return LAYOUT_TEXT.imageTooBig;
  return null;
}
export const setPlanImage = (t: Template, image: string | null) => ({ ...t, image });
