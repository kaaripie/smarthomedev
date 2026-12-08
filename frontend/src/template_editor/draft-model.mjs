// Общая модель рабочего черновика шаблона (буфер редактора) — чистые функции.
// Формат draft = S.templates[i] прототипа v8.12 без изменений (согласовано с областью scenarios).
// Функции возвращают новый draft и не мутируют вход. Тексты — дословно из proto.js.
import { model, isHead, typeName } from './catalog.mjs';
import {
  ensureChannels,
  physicalChannels,
  endpoint,
  planModelChange,
  planParentChange,
} from './compatibility.mjs';

export const DRAFT_TEXT = Object.freeze({
  roomNameRequired: 'Введите название',
  roomExists: 'Комната уже существует',
  roomAdded: 'Комната добавлена в черновик',
  roomRenameRequired: 'Введите название комнаты',
  roomRenameExists: 'Комната с таким именем уже существует',
  saved: 'Сохранено. Назначенные квартирам версии не изменены.',
  dirty: 'Есть несохранённые изменения',
  leave: 'В черновике есть несохранённые изменения. Покинуть редактор без сохранения?',
  childrenFirst: (codes) =>
    'Сначала удалите или переподключите дочерние устройства: ' + codes.join(', '),
  scenariosFirst: (names) =>
    'Сначала уберите устройство из сценариев: ' + names.map((n) => '«' + n + '»').join(', '),
  deleteConfirm: (cat, p) => {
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
  deleted: (code) => 'Устройство ' + code + ' удалено из черновика',
  applied: 'Настройки применены к рабочему черновику. Сохраните или опубликуйте шаблон.',
  appliedCheckScenarios: 'Позиция обновлена. Проверьте связанные сценарии до публикации.',
});

const clone = (o) => JSON.parse(JSON.stringify(o));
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
export function templateContentKey(t) {
  if (!t) return '';
  const n = clone(t);
  for (const key of ATTRIBUTION_KEYS) delete n[key];
  return JSON.stringify(n);
}

/** Пустые комментарии к ярлыкам удаляются при сохранении (stripEmptyPinNotes). */
export function stripEmptyPinNotes(t) {
  const n = clone(t);
  for (const p of n.pins || []) if (typeof p.note === 'string' && !p.note.trim()) delete p.note;
  return n;
}

/** Каналы всех многоканальных позиций в нормализованном виде (migrateChannels). */
export function normalizeDraft(cat, t) {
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
export function nextDraftId(t, prefix, idSeed = 0) {
  const ids = [
    ...(t.rooms || []),
    ...(t.scenarios || []),
    ...(t.engineerChecks || []),
    ...(t.offlineChecks || []),
  ].map((x) => String(x?.id || ''));
  const n = Math.max(idSeed, ...ids.map((id) => +(id.match(/(\d+)$/)?.[1] || 0)), 0);
  return prefix + (n + 1);
}

/** Открыть версию в редакторе (openEditorV64): выделена первая позиция. */
export function openDraft(cat, t) {
  const draft = normalizeDraft(cat, t);
  return { draft, dirty: false, selected: firstKey(cat, draft) };
}

function firstKey(cat, t) {
  const p = t.positions?.[0];
  return p ? p.code : '';
}

// ---------- Комнаты ----------

/** «＋ Комната» → «Добавить» (commitRoom). */
export function addRoom(t, rawName, id) {
  const name = String(rawName || '').trim();
  if (!name) return { ok: false, message: DRAFT_TEXT.roomNameRequired };
  if ((t.rooms || []).some((r) => r.name.toLowerCase() === name.toLowerCase()))
    return { ok: false, message: DRAFT_TEXT.roomExists };
  return {
    ok: true,
    draft: { ...t, rooms: [...t.rooms, { id, name }] },
    message: DRAFT_TEXT.roomAdded,
  };
}

/** Переименование комнаты (renameRoom); ярлык комнаты на плане переименовывается тоже. */
export function renameRoom(t, id, rawName) {
  if (id === 'r0') return { ok: true, noop: true, draft: t };
  const room = t.rooms.find((r) => r.id === id);
  const name = String(rawName || '').trim();
  if (!room || !name) return { ok: false, message: DRAFT_TEXT.roomRenameRequired };
  if (t.rooms.some((r) => r.id !== id && r.name.toLowerCase() === name.toLowerCase()))
    return { ok: false, message: DRAFT_TEXT.roomRenameExists };
  const isPosition = (code) => t.positions.some((p) => p.code === code);
  return {
    ok: true,
    draft: {
      ...t,
      rooms: t.rooms.map((r) => (r.id === id ? { ...r, name } : r)),
      pins: (t.pins || []).map((pin) =>
        pin.code === room.name && !isPosition(pin.code) ? { ...pin, code: name } : pin,
      ),
    },
  };
}

/** Удаление комнаты (removeRoom): устройства и каналы → «Без комнаты», ярлык комнаты удаляется. */
export function removeRoom(t, id) {
  const room = t.rooms.find((r) => r.id === id);
  if (id === 'r0' || !room) return { ok: true, noop: true, draft: t };
  const move = (x) => (x.room === id ? { ...x, room: 'r0' } : x);
  return {
    ok: true,
    draft: {
      ...t,
      rooms: t.rooms.filter((r) => r.id !== id),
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

function replacePosition(t, position) {
  return { ...t, positions: t.positions.map((p) => (p.code === position.code ? position : p)) };
}

/**
 * Изменение названия/комнаты логического устройства (stashDevice).
 * Пустое имя: одноканальное → название типа, канал → прежнее имя. Канал 1 задаёт имя/комнату прибора.
 * Головное: имя всегда = модели, меняется только комната.
 */
export function updateLogical(cat, t, key, { name, room }) {
  const ep = endpoint(cat, t, key);
  if (!ep) return t;
  const p = ep.physical;
  if (isHead(cat, p)) {
    const next = { ...p, name: model(cat, p.model).name, room: room ?? p.room };
    return replacePosition(t, next);
  }
  if (physicalChannels(cat, p) > 1) {
    const channels = p.channels.map((c) =>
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
export function changeModel(cat, t, code, modelId) {
  const p = t.positions.find((x) => x.code === code);
  if (!p) return { ok: false, message: '' };
  const r = planModelChange(cat, t, p, modelId);
  if (!r.ok) return r;
  return { ok: true, draft: replacePosition(t, r.position), message: r.message };
}

/**
 * Смена головного (changeDeviceParent). hasScenarioHint(draft) решает, показать ли
 * «Головное устройство изменено…» (эталон: подстрока «сценарий» в ошибках validateTemplate).
 */
export function changeParent(cat, t, code, headCode, hasScenarioHint = () => false) {
  const p = t.positions.find((x) => x.code === code);
  if (!p) return { ok: false, message: '' };
  const r = planParentChange(cat, t, p, headCode);
  if (!r.ok || r.noop) return { ...r, draft: t };
  const draft = replacePosition(t, r.position);
  return {
    ok: true,
    draft,
    message: hasScenarioHint(draft)
      ? 'Головное устройство изменено. Проверьте связанные локальные сценарии до публикации.'
      : undefined,
  };
}

/**
 * Удаление позиции (deletePosition): запреты → { ok:false, message };
 * иначе { ok:true, confirm, apply() } — apply возвращает новый draft после подтверждения.
 * @param {(t, code) => {name:string}[]} scenariosUsing — из области scenarios
 */
export function planDeletePosition(cat, t, code, scenariosUsing = () => []) {
  const p = t.positions.find((x) => x.code === code);
  if (!p) return { ok: false, message: '' };
  const children = t.positions.filter((x) => x.parent === code);
  if (children.length)
    return { ok: false, message: DRAFT_TEXT.childrenFirst(children.map((x) => x.code)) };
  const used = scenariosUsing(t, code);
  if (used.length)
    return { ok: false, message: DRAFT_TEXT.scenariosFirst(used.map((s) => s.name)) };
  return {
    ok: true,
    confirm: DRAFT_TEXT.deleteConfirm(cat, p),
    apply: () => {
      const positions = t.positions.filter((x) => x.code !== code);
      return {
        draft: {
          ...t,
          positions,
          pins: (t.pins || []).filter(
            (x) => x.code !== code && !String(x.code).startsWith(code + '~'),
          ),
        },
        selected: positions[0]?.code || '',
        message: DRAFT_TEXT.deleted(code),
      };
    },
  };
}
