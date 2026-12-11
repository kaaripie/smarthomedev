// Группы устройств шаблона (согласовано 11.12.2026) – чистые функции над черновиком.
// Участник группы – логический канал исполнительного устройства ('S1' или 'S1~2').
// Правила: один тип каталога (typeId), не меньше двух участников, канал – не более чем в одной
// группе, комната участников равна комнате группы (меняется только у группы), комната – не r0.
// Функции не мутируют вход; тексты – для тостов и ошибок публикации.
import type { Catalog } from './catalog.ts';
import type { DeviceGroup, Position, PositionChannel, Template } from '../types/domain.ts';
import { endpoint, logicalPositions, roomName, type Endpoint } from './compatibility.ts';

export const GROUP_NAME_MAX = 80;
export const GROUP_MIN_MEMBERS = 2;
/** Комната «Без комнаты»: группу в ней создать нельзя (у группы УД родитель – комната). */
const NO_ROOM = 'r0';

export const GROUP_TEXT = Object.freeze({
  nameRequired: 'Введите название группы',
  nameTooLong: 'Название группы – до ' + GROUP_NAME_MAX + ' символов',
  nameExists: 'Группа с таким названием уже есть',
  roomRequired: 'Выберите комнату группы',
  membersMin: 'Добавьте в группу не меньше двух устройств',
  memberUnknown: (key: string) => 'Устройство группы не найдено: ' + key,
  memberNotExecutor: (key: string) => 'В группу входят только исполнительные устройства: ' + key,
  memberType: (key: string) => 'Устройство другого типа, чем группа: ' + key,
  memberTaken: (key: string) => 'Устройство уже входит в другую группу: ' + key,
  noCandidates: 'Нет исполнительных устройств одного типа, которые можно объединить в группу',
  created: (name: string) => 'Группа «' + name + '» добавлена в черновик',
  updated: (name: string) => 'Группа «' + name + '» изменена',
  left: (name: string) => 'Устройство убрано из группы «' + name + '»',
  dissolved: (name: string) => 'Группа «' + name + '» расформирована',
  dissolvedLast: (name: string) =>
    'В группе «' + name + '» осталось одно устройство, группа расформирована',
  roomLocked: 'Комната устройства задаётся группой. Измените комнату группы.',
  // Ошибки validateTemplate (публикация и «Применить к черновику»).
  issueId: 'Повторяется или не задан ID группы',
  issueName: (name: string) => 'Некорректное или повторное название группы: ' + name,
  issueRoom: (name: string) => 'Неизвестная комната группы «' + name + '»',
  issueType: (name: string) => 'Группа «' + name + '»: тип не является исполнительным',
  issueSize: (name: string) => 'В группе «' + name + '» меньше двух устройств',
  issueMember: (name: string, key: string) =>
    'Группа «' + name + '»: недопустимое устройство ' + key,
  issueMemberRoom: (name: string, key: string) =>
    'Группа «' + name + '»: комната устройства ' + key + ' не совпадает с комнатой группы',
});

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));
const lc = (s: unknown) =>
  String(s ?? '')
    .trim()
    .toLocaleLowerCase();

/** Группы шаблона (отсутствующее поле – пустой список). */
export function groupsOf(t: Pick<Template, 'groups'> | null | undefined): DeviceGroup[] {
  return Array.isArray(t?.groups) ? t.groups : [];
}

/** Группа по id. */
export function groupById(t: Pick<Template, 'groups'> | null | undefined, id: string) {
  return groupsOf(t).find((g) => g.id === id);
}

/** Группа, в которую входит логический канал key. */
export function groupOfKey(t: Pick<Template, 'groups'> | null | undefined, key: string) {
  return groupsOf(t).find((g) => g.members.includes(key));
}

/** Тип группы для логического канала: typeId исполнительного типа каталога или ''. */
export function groupTypeOf(cat: Catalog, p: Pick<Position, 'type'> | null | undefined) {
  const pt = cat.positionTypes[p?.type as string];
  const dt = pt && cat.deviceTypes.get(pt.typeId);
  return dt && dt.kind === 'executor' ? dt.id : '';
}

/** Название типа группы («Выключатель»). */
export function groupTypeName(cat: Catalog, type: string) {
  return cat.deviceTypes.get(type)?.name || type;
}

/** Пункт выбора канала в модалке: имя, текущая комната и тип в одной строке. */
export interface GroupCandidate {
  key: string;
  code: string;
  name: string;
  room: string;
  roomName: string;
  type: string;
  label: string;
}

/**
 * Каналы, которые можно добавить в группу: исполнительные, со всей квартиры, не входящие в
 * другую группу (кроме groupId), и – если задан type – только этого типа.
 */
export function groupCandidates(
  cat: Catalog,
  t: Template,
  { type = '', groupId = '' }: { type?: string; groupId?: string } = {},
): GroupCandidate[] {
  const taken = new Set(
    groupsOf(t)
      .filter((g) => g.id !== groupId)
      .flatMap((g) => g.members),
  );
  return logicalPositions(cat, t)
    .map((ep) => ({ ep, type: groupTypeOf(cat, ep.physical) }))
    .filter(({ ep, type: kind }) => kind && !taken.has(ep.key) && (!type || kind === type))
    .map(({ ep, type: kind }) => ({
      key: ep.key,
      code: ep.code,
      name: String(ep.name || ep.code),
      room: String(ep.room || NO_ROOM),
      roomName: roomName(t, ep.room),
      type: kind,
      label: String(ep.name || ep.code) + ' · ' + ep.code + ' · ' + roomName(t, ep.room),
    }));
}

/** Первый участник новой группы: только каналы типа, у которого свободно хотя бы два канала. */
export function firstMemberCandidates(cat: Catalog, t: Template) {
  const all = groupCandidates(cat, t);
  const count = new Map<string, number>();
  for (const c of all) count.set(c.type, (count.get(c.type) || 0) + 1);
  return all.filter((c) => (count.get(c.type) || 0) >= GROUP_MIN_MEMBERS);
}

/**
 * Состояние модалки «Добавить группу»: выбранные участники задают тип; следующий выбор –
 * из оставшихся каналов того же типа. canSave – есть имя, комната и не меньше двух участников.
 */
export function groupDialogState(
  cat: Catalog,
  t: Template,
  input: { name?: string; room?: string; members?: string[] },
) {
  const members = (input.members || []).filter(Boolean);
  const first = members[0] ? endpoint(cat, t, members[0]) : null;
  const type = first ? groupTypeOf(cat, first.physical) : '';
  const pool = type ? groupCandidates(cat, t, { type }) : firstMemberCandidates(cat, t);
  const next = pool.filter((c) => !members.includes(c.key));
  return {
    type,
    typeName: type ? groupTypeName(cat, type) : '',
    first: firstMemberCandidates(cat, t),
    next,
    /** Показывать поле следующего устройства: тип выбран и есть ещё каналы этого типа. */
    showNext: Boolean(type) && next.length > 0,
    canSave:
      Boolean(String(input.name || '').trim()) &&
      Boolean(input.room && input.room !== NO_ROOM) &&
      members.length >= GROUP_MIN_MEMBERS,
  };
}

/** Комнаты, доступные группе (все, кроме «Без комнаты»). */
export function groupRoomItems(t: Template) {
  return (t.rooms || [])
    .filter((r) => r.id !== NO_ROOM)
    .map((r) => ({ value: r.id, label: r.name }));
}

// ---------- Изменение черновика ----------

/** Комната логического канала key (канал 1 задаёт комнату прибора, как в updateLogical). */
function setEndpointRoom(cat: Catalog, t: Template, key: string, room: string): Template {
  const ep = endpoint(cat, t, key);
  if (!ep) return t;
  const p = ep.physical;
  let next: Position;
  if (Array.isArray(ep.channels) && ep.channels.length > 1) {
    const channels = (ep.channels as PositionChannel[]).map((c) =>
      c.index === ep.index ? { ...c, room } : c,
    );
    next = { ...p, channels, room: channels[0].room };
  } else next = { ...p, room };
  return { ...t, positions: t.positions.map((x) => (x.code === p.code ? next : x)) };
}

function withRooms(cat: Catalog, t: Template, members: string[], room: string) {
  return members.reduce((acc, key) => setEndpointRoom(cat, acc, key, room), t);
}

function replaceGroups(t: Template, groups: DeviceGroup[]): Template {
  return { ...t, groups };
}

function nameIssue(t: Template, name: string, selfId = '') {
  if (!name) return GROUP_TEXT.nameRequired;
  if (name.length > GROUP_NAME_MAX) return GROUP_TEXT.nameTooLong;
  if (groupsOf(t).some((g) => g.id !== selfId && lc(g.name) === lc(name)))
    return GROUP_TEXT.nameExists;
  return '';
}

function roomIssue(t: Template, room: string | undefined) {
  return room && room !== NO_ROOM && (t.rooms || []).some((r) => r.id === room)
    ? ''
    : GROUP_TEXT.roomRequired;
}

/** Проверка участников новой группы: тип, исполнительность, занятость. '' – всё в порядке. */
function membersIssue(cat: Catalog, t: Template, members: string[], selfId = '') {
  if (new Set(members).size !== members.length || members.length < GROUP_MIN_MEMBERS)
    return GROUP_TEXT.membersMin;
  let type = '';
  for (const key of members) {
    const ep = endpoint(cat, t, key);
    if (!ep || ep.key !== key) return GROUP_TEXT.memberUnknown(key);
    const kind = groupTypeOf(cat, ep.physical);
    if (!kind) return GROUP_TEXT.memberNotExecutor(key);
    if (type && kind !== type) return GROUP_TEXT.memberType(key);
    type = kind;
    const other = groupOfKey(t, key);
    if (other && other.id !== selfId) return GROUP_TEXT.memberTaken(key);
  }
  return '';
}

/**
 * «Сохранить» в модалке «Добавить группу». Участники переезжают в комнату группы.
 * → { ok:false, message } | { ok:true, draft, group, message }
 */
export function createGroup(
  cat: Catalog,
  t: Template,
  input: { name?: unknown; room?: string; members?: string[] },
  id: string,
) {
  const name = String(input.name ?? '').trim();
  const members = [...(input.members || [])];
  const issue = nameIssue(t, name) || roomIssue(t, input.room) || membersIssue(cat, t, members);
  if (issue) return { ok: false as const, message: issue };
  const first = endpoint(cat, t, members[0]) as Endpoint;
  const group: DeviceGroup = {
    id,
    name,
    room: input.room as string,
    type: groupTypeOf(cat, first.physical),
    members,
  };
  const draft = replaceGroups(withRooms(cat, t, members, group.room), [...groupsOf(t), group]);
  return { ok: true as const, draft, group, message: GROUP_TEXT.created(name) };
}

/**
 * Настройки группы: название и комната. Смена комнаты переносит все каналы группы.
 * → { ok:false, message } | { ok:true, draft, noop? }
 */
export function updateGroup(
  cat: Catalog,
  t: Template,
  id: string,
  patch: { name?: unknown; room?: string },
) {
  const g = groupById(t, id);
  if (!g) return { ok: false as const, message: '' };
  const name = patch.name === undefined ? g.name : String(patch.name).trim();
  const room = patch.room ?? g.room;
  const issue = nameIssue(t, name, id) || roomIssue(t, room);
  if (issue) return { ok: false as const, message: issue };
  if (name === g.name && room === g.room) return { ok: true as const, noop: true, draft: t };
  const next = { ...g, name, room };
  const draft = replaceGroups(
    room === g.room ? t : withRooms(cat, t, g.members, room),
    groupsOf(t).map((x) => (x.id === id ? next : x)),
  );
  return { ok: true as const, draft, message: GROUP_TEXT.updated(name) };
}

/** «Расформировать группу»: каналы остаются в комнате группы. */
export function dissolveGroup(t: Template, id: string) {
  const g = groupById(t, id);
  if (!g) return { ok: false as const, message: '' };
  return {
    ok: true as const,
    draft: replaceGroups(
      t,
      groupsOf(t).filter((x) => x.id !== id),
    ),
    message: GROUP_TEXT.dissolved(g.name),
  };
}

/**
 * «Убрать из группы»: канал остаётся в своей комнате. Если в группе осталось меньше двух
 * каналов, группа удаляется (dissolved=true).
 */
export function removeFromGroup(t: Template, key: string) {
  const g = groupOfKey(t, key);
  if (!g) return { ok: false as const, message: '' };
  const members = g.members.filter((m) => m !== key);
  const dissolved = members.length < GROUP_MIN_MEMBERS;
  const groups = dissolved
    ? groupsOf(t).filter((x) => x.id !== g.id)
    : groupsOf(t).map((x) => (x.id === g.id ? { ...x, members } : x));
  return {
    ok: true as const,
    draft: replaceGroups(t, groups),
    dissolved,
    group: g,
    message: dissolved ? GROUP_TEXT.dissolvedLast(g.name) : GROUP_TEXT.left(g.name),
  };
}

/**
 * Убрать из групп каналы, которых больше нет (удалено устройство) или которые перестали
 * подходить группе; группы меньше двух каналов удаляются. Шаблон без групп не меняется.
 */
export function pruneGroups(cat: Catalog, t: Template) {
  if (!Array.isArray(t.groups)) return { draft: t, dissolved: [] as string[] };
  const dissolved: string[] = [];
  const groups = t.groups.flatMap((g) => {
    const members = g.members.filter((key) => {
      const ep = endpoint(cat, t, key);
      return ep && ep.key === key && groupTypeOf(cat, ep.physical) === g.type;
    });
    if (members.length < GROUP_MIN_MEMBERS) {
      dissolved.push(g.name);
      return [];
    }
    return [members.length === g.members.length ? g : { ...g, members }];
  });
  const same =
    groups.length === t.groups.length &&
    groups.every((g, i) => g === (t.groups as DeviceGroup[])[i]);
  return { draft: same ? t : replaceGroups(t, groups), dissolved };
}

/** Группы комнаты roomId расформировываются при её удалении. */
export function dropRoomGroups(t: Template, roomId: string) {
  const gone = groupsOf(t).filter((g) => g.room === roomId);
  if (!gone.length) return { draft: t, dissolved: [] as string[] };
  return {
    draft: replaceGroups(
      t,
      groupsOf(t).filter((g) => g.room !== roomId),
    ),
    dissolved: gone.map((g) => g.name),
  };
}

/** Комната канала заблокирована: канал входит в группу. */
export function roomLocked(t: Template, key: string) {
  return Boolean(groupOfKey(t, key));
}

// ---------- Проверка шаблона ----------

/** Ошибки групп для validateTemplate (публикация); пусто – группы корректны. */
export function groupIssues(cat: Catalog, t: Template) {
  if (t.groups === undefined) return [];
  if (!Array.isArray(t.groups)) return ['Группы должны быть списком'];
  const errors: string[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  const seen = new Set<string>();
  for (const g of t.groups) {
    if (!g || typeof g.id !== 'string' || !g.id || ids.has(g.id)) errors.push(GROUP_TEXT.issueId);
    ids.add(g?.id);
    const name = typeof g?.name === 'string' ? g.name.trim() : '';
    if (!name || name.length > GROUP_NAME_MAX || names.has(lc(name)))
      errors.push(GROUP_TEXT.issueName(String(g?.name ?? '')));
    names.add(lc(name));
    if (roomIssue(t, g?.room)) errors.push(GROUP_TEXT.issueRoom(name));
    if (!cat.deviceTypes.get(g?.type) || cat.deviceTypes.get(g.type)!.kind !== 'executor')
      errors.push(GROUP_TEXT.issueType(name));
    const members = Array.isArray(g?.members) ? g.members : [];
    if (new Set(members).size < GROUP_MIN_MEMBERS) errors.push(GROUP_TEXT.issueSize(name));
    for (const key of members) {
      const ep = endpoint(cat, t, key);
      if (!ep || ep.key !== key || groupTypeOf(cat, ep.physical) !== g.type || seen.has(key))
        errors.push(GROUP_TEXT.issueMember(name, key));
      else if (ep.room !== g.room) errors.push(GROUP_TEXT.issueMemberRoom(name, key));
      seen.add(key);
    }
  }
  return [...new Set(errors)];
}

// ---------- Представление ----------

/** Узлы комнаты для дерева: каналы вне групп и группы с их каналами, в порядке шаблона. */
export function roomTree(cat: Catalog, t: Template, roomId: string) {
  const items = logicalPositions(cat, t).filter((ep) => ep.room === roomId);
  const groups = groupsOf(t).filter((g) => g.room === roomId);
  const inGroup = new Set(groups.flatMap((g) => g.members));
  return {
    count: items.length,
    groups: groups.map((g) => ({
      group: g,
      items: g.members
        .map((key) => items.find((ep) => ep.key === key))
        .filter((ep): ep is Endpoint => Boolean(ep)),
    })),
    loose: items.filter((ep) => !inGroup.has(ep.key)),
  };
}

/** Описание группы: «Выключатель · 3 устройства». */
export function groupDescriptor(cat: Catalog, g: DeviceGroup) {
  return groupTypeName(cat, g.type) + ' · ' + devicesCount(g.members.length);
}

/** «1 устройство», «3 устройства», «5 устройств». */
export function devicesCount(n: number) {
  const word =
    n % 10 === 1 && n % 100 !== 11
      ? 'устройство'
      : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)
        ? 'устройства'
        : 'устройств';
  return n + ' ' + word;
}

export { clone as cloneGroups };
