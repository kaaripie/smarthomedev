// Общая модель рабочего черновика шаблона (буфер редактора) — чистые функции.
// Формат draft = S.templates[i] прототипа v8.12 без изменений (согласовано с областью scenarios).
// Функции возвращают новый draft и не мутируют вход. Тексты — дословно из proto.js.
import type { Catalog } from './catalog.ts';
import type { Position, PositionChannel, Room, Template } from '../types/domain.ts';
import { model, isHead, typeName } from './catalog.ts';
import {
  ensureChannels,
  physicalChannels,
  endpoint,
  planModelChange,
  planParentChange,
} from './compatibility.ts';
import { dropRoomGroups, groupOfKey, pruneGroups } from './groups.ts';

export const DRAFT_TEXT = Object.freeze({
  roomNameRequired: 'Введите название',
  roomExists: 'Комната уже существует',
  roomAdded: 'Комната добавлена в черновик',
  roomRenameRequired: 'Введите название комнаты',
  roomRenameExists: 'Комната с таким именем уже существует',
  saved: 'Сохранено. Назначенные квартирам версии не изменены.',
  dirty: 'Есть несохранённые изменения',
  leave: 'В черновике есть несохранённые изменения. Покинуть редактор без сохранения?',
  childrenFirst: (codes: string[]) =>
    'Сначала удалите или переподключите дочерние устройства: ' + codes.join(', '),
  scenariosFirst: (names: string[]) =>
    'Сначала уберите устройство из сценариев: ' + names.map((n) => '«' + n + '»').join(', '),
  deleteConfirm: (cat: Catalog, p: Position) => {
    const n = physicalChannels(cat, p);
    return (
      'Удалить ' +
      (n > 1
        ? 'устройство «' +
          typeName(cat, p) +
          '» (' +
          p.code +
          ') вместе с ' +
          n +
          ' логическими устройствами'
        : 'устройство «' + p.name + '» (' + p.code + ')') +
      ' из черновика шаблона? Код ' +
      p.code +
      ' повторно не выдаётся.'
    );
  },
  deleted: (code: string) => 'Устройство ' + code + ' удалено из черновика',
  applied: 'Настройки применены к рабочему черновику. Сохраните или опубликуйте шаблон.',
  appliedCheckScenarios: 'Позиция обновлена. Проверьте связанные сценарии до публикации.',
});

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));
const ATTRIBUTION_KEYS = [
  'createdAt',
  'createdBy',
  'createdByName',
  'createdByEmail',
  'updatedAt',
  'updatedBy',
  'updatedByName',
  'updatedByEmail',
  'publishedAt',
  'publishedBy',
  'publishedByName',
  'publishedByEmail',
];

/** Ключ содержимого без атрибуции (templateContentKey): решает, ставить ли штамп изменения. */
export function templateContentKey(t: Template) {
  if (!t) return '';
  const n: Record<string, unknown> = clone(t);
  for (const key of ATTRIBUTION_KEYS) delete n[key];
  return JSON.stringify(n);
}

/** Пустые комментарии к ярлыкам удаляются при сохранении (stripEmptyPinNotes). */
export function stripEmptyPinNotes(t: Template) {
  const n = clone(t);
  for (const p of n.pins || []) if (typeof p.note === 'string' && !p.note.trim()) delete p.note;
  return n;
}

/** Каналы всех многоканальных позиций в нормализованном виде (migrateChannels). */
export function normalizeDraft(cat: Catalog, t: Template) {
  return {
    ...clone(t),
    // Шаблон без структуры (общий сид реестра) открывается с системной «Без комнаты».
    rooms: t.rooms?.length ? clone(t.rooms) : [{ id: 'r0', name: 'Без комнаты' }],
    positions: (t.positions || []).map((p) => ensureChannels(cat, p)),
    pins: clone(t.pins || []),
  };
}

/**
 * Новый ID внутри шаблона (комнаты, сценарии, проверки): prefix + (max числового суффикса
 * id черновика или idSeed) + 1. Уникальность нужна только в пределах шаблона.
 */
export function nextDraftId(t: Template, prefix: string, idSeed = 0) {
  const ids = [
    ...(t.rooms || []),
    ...(t.groups || []),
    ...(t.scenarios || []),
    ...(t.engineerChecks || []),
    // offlineChecks в типе не описан (unknown): элементы — записи с id.
    ...((t.offlineChecks as Array<{ id?: unknown } | null>) || []),
  ].map((x) => String(x?.id || ''));
  const n = Math.max(idSeed, ...ids.map((id) => +(id.match(/(\d+)$/)?.[1] || 0)), 0);
  return prefix + (n + 1);
}

/** Открыть версию в редакторе (openEditorV64): выделена первая позиция. */
export function openDraft(cat: Catalog, t: Template) {
  const draft = normalizeDraft(cat, t);
  return { draft, dirty: false, selected: firstKey(cat, draft) };
}

function firstKey(cat: Catalog, t: Template) {
  const p = t.positions?.[0];
  return p ? p.code : '';
}

// ---------- Комнаты ----------

/** «＋ Комната» → «Добавить» (commitRoom). */
export function addRoom(t: Template, rawName: unknown, id: string) {
  const name = String(rawName || '').trim();
  if (!name) return { ok: false as const, message: DRAFT_TEXT.roomNameRequired };
  if ((t.rooms || []).some((r) => r.name.toLowerCase() === name.toLowerCase()))
    return { ok: false as const, message: DRAFT_TEXT.roomExists };
  return {
    ok: true as const,
    // Черновик редактора нормализован (normalizeDraft): rooms задан.
    draft: { ...t, rooms: [...t.rooms!, { id, name }] },
    message: DRAFT_TEXT.roomAdded,
  };
}

/** Переименование комнаты (renameRoom); ярлык комнаты на плане переименовывается тоже. */
export function renameRoom(t: Template, id: string, rawName: unknown) {
  if (id === 'r0') return { ok: true as const, noop: true, draft: t };
  // Черновик редактора нормализован (normalizeDraft): rooms задан.
  const rooms = t.rooms!;
  const room = rooms.find((r) => r.id === id);
  const name = String(rawName || '').trim();
  if (!room || !name) return { ok: false as const, message: DRAFT_TEXT.roomRenameRequired };
  if (rooms.some((r) => r.id !== id && r.name.toLowerCase() === name.toLowerCase()))
    return { ok: false as const, message: DRAFT_TEXT.roomRenameExists };
  const isPosition = (code: string) => t.positions.some((p) => p.code === code);
  return {
    ok: true as const,
    draft: {
      ...t,
      rooms: rooms.map((r) => (r.id === id ? { ...r, name } : r)),
      pins: (t.pins || []).map((pin) =>
        pin.code === room.name && !isPosition(pin.code) ? { ...pin, code: name } : pin,
      ),
    },
  };
}

/**
 * Удаление комнаты (removeRoom): устройства и каналы → «Без комнаты», ярлык комнаты удаляется.
 * Группы комнаты расформировываются (у группы нет комнаты «Без комнаты»).
 */
export function removeRoom(t: Template, id: string) {
  // Черновик редактора нормализован (normalizeDraft): rooms задан.
  const rooms = t.rooms!;
  const room = rooms.find((r) => r.id === id);
  if (id === 'r0' || !room) return { ok: true as const, noop: true, draft: t };
  const move = <X extends { room?: string }>(x: X): X => (x.room === id ? { ...x, room: 'r0' } : x);
  const { draft: rest, dissolved } = dropRoomGroups(t, id);
  return {
    ok: true as const,
    dissolved,
    draft: {
      ...rest,
      rooms: rooms.filter((r: Room) => r.id !== id),
      positions: t.positions.map((p) => {
        const next = move(p);
        return p.channels ? { ...next, channels: p.channels.map(move) } : next;
      }),
      pins: (t.pins || []).filter(
        (p) => p.code !== room.name || t.positions.some((x) => x.code === p.code),
      ),
    },
  };
}

// ---------- Позиции ----------

function replacePosition(t: Template, position: Position) {
  return { ...t, positions: t.positions.map((p) => (p.code === position.code ? position : p)) };
}

/**
 * Изменение названия/комнаты логического устройства (stashDevice).
 * Пустое имя: одноканальное → название типа, канал → прежнее имя. Канал 1 задаёт имя/комнату прибора.
 * Головное: имя всегда = модели, меняется только комната.
 */
export function updateLogical(
  cat: Catalog,
  t: Template,
  key: string,
  { name, room }: { name?: unknown; room?: string },
) {
  const ep = endpoint(cat, t, key);
  if (!ep) return t;
  const p = ep.physical;
  // Комната канала из группы задаётся группой (updateGroup), здесь не меняется.
  if (room !== undefined && groupOfKey(t, ep.key)) room = undefined;
  if (isHead(cat, p)) {
    // Модель головной позиции есть в каталоге (isHead).
    const next = { ...p, name: model(cat, p.model)!.name, room: room ?? p.room };
    return replacePosition(t, next);
  }
  if (physicalChannels(cat, p) > 1) {
    // Многоканальная позиция нормализована ensureChannels: channels задан.
    const channels = p.channels!.map((c: PositionChannel) =>
      c.index === ep.index
        ? {
            ...c,
            name: name === undefined ? c.name : String(name).trim() || c.name,
            room: room ?? c.room,
          }
        : c,
    );
    const first = channels[0];
    return replacePosition(t, { ...p, channels, name: first.name, room: first.room });
  }
  return replacePosition(t, {
    ...p,
    name: name === undefined ? p.name : String(name).trim() || typeName(cat, p),
    room: room ?? p.room,
  });
}

/** Смена модели (changeDeviceModel) → { ok, draft?, message? }. */
export function changeModel(cat: Catalog, t: Template, code: string, modelId: string) {
  const p = t.positions.find((x) => x.code === code);
  if (!p) return { ok: false as const, message: '' };
  const r = planModelChange(cat, t, p, modelId);
  if (!r.ok) return r;
  // ok: planModelChange вернул position.
  return {
    ok: true as const,
    draft: pruneGroups(cat, replacePosition(t, r.position as Position)).draft,
    message: r.message,
  };
}

/**
 * Смена головного (changeDeviceParent). hasScenarioHint(draft) решает, показать ли
 * «Головное устройство изменено…» (эталон: подстрока «сценарий» в ошибках validateTemplate).
 */
export function changeParent(
  cat: Catalog,
  t: Template,
  code: string,
  headCode: string,
  hasScenarioHint: (draft: Template) => boolean = () => false,
) {
  const p = t.positions.find((x) => x.code === code);
  if (!p) return { ok: false as const, message: '' };
  const r = planParentChange(cat, t, p, headCode);
  if (!r.ok || r.noop) return { ...r, draft: t };
  // ok и не noop: planParentChange вернул position.
  const draft = replacePosition(t, r.position as Position);
  return {
    ok: true as const,
    draft,
    message: hasScenarioHint(draft)
      ? 'Головное устройство изменено. Проверьте связанные локальные сценарии до публикации.'
      : undefined,
  };
}

/**
 * Удаление позиции (deletePosition): запреты → { ok:false, message };
 * иначе { ok:true, confirm, apply() } — apply возвращает новый draft после подтверждения.
 * scenariosUsing — из области scenarios.
 */
export function planDeletePosition(
  cat: Catalog,
  t: Template,
  code: string,
  scenariosUsing: (t: Template, code: string) => Array<{ name: string }> = () => [],
) {
  const p = t.positions.find((x) => x.code === code);
  if (!p) return { ok: false as const, message: '' };
  const children = t.positions.filter((x) => x.parent === code);
  if (children.length)
    return { ok: false as const, message: DRAFT_TEXT.childrenFirst(children.map((x) => x.code)) };
  const used = scenariosUsing(t, code);
  if (used.length)
    return { ok: false as const, message: DRAFT_TEXT.scenariosFirst(used.map((s) => s.name)) };
  return {
    ok: true as const,
    confirm: DRAFT_TEXT.deleteConfirm(cat, p),
    apply: () => {
      const positions = t.positions.filter((x) => x.code !== code);
      // Каналы удалённого устройства уходят из групп; группа меньше двух каналов удаляется.
      const { draft, dissolved } = pruneGroups(cat, {
        ...t,
        positions,
        pins: (t.pins || []).filter(
          (x) => x.code !== code && !String(x.code).startsWith(code + '~'),
        ),
      });
      return {
        draft,
        dissolved,
        selected: positions[0]?.code || '',
        message: DRAFT_TEXT.deleted(code),
      };
    },
  };
}
