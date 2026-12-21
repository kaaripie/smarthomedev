// Контракт ответов двух запросов сотрудника застройщика о приглашениях жителя (UC-19, v8.12
// openResidentInvite/apartments()): getInvitationOverview (список) и getApartmentInvitation
// (карточка). Клиент ЛК в HTTP-режиме принимает ответ только при точном совпадении формы и
// области (объект, актор, роль, квартира) с запросом и сессией. Это защита от лишних данных
// в ответе, а не проверка прав: права проверяет сервер ЛК.
//
// Семантика ролей (как inviteBlocker/inviteOwner/usableInvitation прототипа):
// - отвечать можно только manager и admin; любой другой роли — нарушение контракта;
// - ссылка (share) — только в карточке, только менеджеру-ответственному при наличии
//   приглашения; в списке ссылок нет никогда;
// - canTake — только менеджеру и только у квартиры без ответственного; canAssign — только admin;
//   после получения дома жителем (UC-20) оба false;
// - canIssue === !blocker и возможен только у ответственного менеджера;
// - canRevoke — только ответственному менеджеру, при неотозванном приглашении и до жителя;
// - контакты менеджеров наружу не идут: только признак hasContacts.
import { INVITATION_LIFETIMES, invitationReasons } from '../resident/invitation-rules.ts';
import { isNavigationToken } from '../resident/route.ts';

export const STAFF_INVITATION_QUERIES = Object.freeze([
  'getInvitationOverview',
  'getApartmentInvitation',
]);

const STAFF_ROLES = ['manager', 'admin'];

/** Сессия клиента (role, actorId) — та, что пришла с ответом getSession. */
type StaffSession = { role?: unknown; actorId?: unknown };
/** Тело запроса: objectId (оба запроса), rowId (карточка). */
type StaffPayload = { objectId?: unknown; rowId?: unknown } | null | undefined;
const STATUS: Readonly<Record<string, string[]>> = Object.freeze({
  accepted: ['Принято жителем', 'green', 'accepted'],
  none: ['Не сформировано', 'gray', 'none'],
  revoked: ['Отозвано', 'gray', 'revoked'],
  expired: ['Срок истёк', 'red', 'expired'],
  suspended_service: ['Приостановлено · сервис', 'yellow', 'suspended'],
  active: ['Сформировано', 'blue', 'active'],
});
const HANDOFF = ['inviteNeeded', 'inviteWaiting', 'blocked', 'service', 'archive'];
const NOT_RESPONSIBLE = 'Приглашениями квартиры управляет ответственный менеджер: ';

type Rec = Record<string, unknown>;
const record = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const bool = (v: unknown): v is boolean => typeof v === 'boolean';
const revision = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
const isoTime = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isoOrNull = (v: unknown) => v === null || isoTime(v);
const exactKeys = (value: unknown, required: string[], optional: string[] = []): value is Rec => {
  if (!record(value)) return false;
  const keys = Object.keys(value);
  return (
    required.every((key) => Object.hasOwn(value, key)) &&
    keys.every((key) => required.includes(key) || optional.includes(key))
  );
};

const VIEW_KEYS = [
  'objectId',
  'rowId',
  'number',
  'status',
  'handoff',
  'blocker',
  'responsible',
  'canTake',
  'canAssign',
  'canIssue',
  'canRevoke',
  'usable',
  'invitation',
  'serviceOpen',
];

function statusOk(status: unknown) {
  if (!exactKeys(status, ['key', 'label', 'color', 'filterKey'])) return false;
  const expected = (Object.hasOwn(STATUS, status.key as string) &&
    STATUS[status.key as string]) as string[];
  return (
    Boolean(expected) &&
    status.label === expected[0] &&
    status.color === expected[1] &&
    status.filterKey === expected[2]
  );
}

function blockerOk(blocker: unknown) {
  if (blocker === null) return true;
  if (!exactKeys(blocker, ['reason', 'message'])) return false;
  // NOT_RESPONSIBLE — единственная причина с переменным текстом (имя ответственного).
  if (blocker.reason === 'NOT_RESPONSIBLE')
    return (
      typeof blocker.message === 'string' &&
      blocker.message.startsWith(NOT_RESPONSIBLE) &&
      text(blocker.message.slice(NOT_RESPONSIBLE.length))
    );
  return (
    Object.hasOwn(invitationReasons, blocker.reason as string) &&
    blocker.message === invitationReasons[blocker.reason as string]
  );
}

function responsibleOk(responsible: unknown, session: StaffSession) {
  if (responsible === null) return true;
  return (
    exactKeys(responsible, ['id', 'name', 'hasContacts', 'isMe']) &&
    text(responsible.id) &&
    text(responsible.name) &&
    bool(responsible.hasContacts) &&
    responsible.isMe === (responsible.id === session.actorId)
  );
}

function invitationOk(invitation: unknown) {
  if (invitation === null) return true;
  return (
    exactKeys(invitation, [
      'lifetime',
      'createdAt',
      'expiresAt',
      'revokedAt',
      'revokedByResident',
    ]) &&
    Object.hasOwn(INVITATION_LIFETIMES, invitation.lifetime as string) &&
    isoTime(invitation.createdAt) &&
    isoOrNull(invitation.expiresAt) &&
    isoOrNull(invitation.revokedAt) &&
    bool(invitation.revokedByResident) &&
    (!invitation.revokedByResident || invitation.revokedAt !== null)
  );
}

// Ссылка жителя — только относительный hash-маршрут навигационной страницы ЛК
// (publicUrl producer: «#/resident/<token>»; «#resident/<token>» — форма ссылок v8.12,
// её же принимает parseResidentRoute). Токен — сырой (без %-кодирования) длинный
// навигационный токен. Абсолютные адреса, другие маршруты (в т.ч. «#/receive/») и схемы
// не договорены: UI открывает ссылку и кладёт её в QR, поэтому — отказ.
const SHARE_URL = /^#\/?resident\/([^/?#]*)$/;
const shareUrlOk = (url: unknown) => {
  const match = typeof url === 'string' && SHARE_URL.exec(url);
  return Boolean(match) && isNavigationToken((match as RegExpExecArray)[1]);
};

function shareOk(share: unknown) {
  return (
    exactKeys(share, ['url', 'address', 'timeZone']) &&
    shareUrlOk(share.url) &&
    typeof share.address === 'string' &&
    text(share.timeZone)
  );
}

// Одна строка/карточка. withShare: разрешена ли ссылка в этом ответе вообще (только карточка).
function viewOk(
  value: unknown,
  {
    objectId,
    session,
    withShare,
  }: { objectId: unknown; session: StaffSession; withShare: boolean },
) {
  if (!exactKeys(value, VIEW_KEYS, withShare ? ['share'] : [])) return false;
  // Форма вложенных полей проверяется ниже (statusOk, responsibleOk, invitationOk) до чтения.
  const view = value as Rec & {
    responsible: { isMe?: unknown } | null;
    status: { key?: unknown } | null;
    invitation: { revokedAt?: unknown } | null;
  };
  const manager = session.role === 'manager';
  const owner = manager && view.responsible?.isMe === true;
  const accepted = view.status?.key === 'accepted';
  if (
    view.objectId !== objectId ||
    !text(view.rowId) ||
    !text(view.number) ||
    !statusOk(view.status) ||
    !HANDOFF.includes(view.handoff as string) ||
    !blockerOk(view.blocker) ||
    !responsibleOk(view.responsible, session) ||
    !invitationOk(view.invitation) ||
    ![
      view.canTake,
      view.canAssign,
      view.canIssue,
      view.canRevoke,
      view.usable,
      view.serviceOpen,
    ].every(bool)
  )
    return false;
  // Согласованность состояния (invitationStatus/developerHandoffState).
  if (accepted !== (view.handoff === 'archive')) return false;
  const status = view.status as { key: string };
  if (status.key === 'none' && view.invitation !== null) return false;
  if (!['none', 'accepted'].includes(status.key) && view.invitation === null) return false;
  if (status.key === 'revoked' && view.invitation!.revokedAt === null) return false;
  if (view.handoff === 'blocked' && view.blocker === null) return false;
  if (status.key === 'suspended_service' && !view.serviceOpen && view.handoff === 'service')
    return false;
  // Права по роли.
  // canTake/canAssign: только по своей роли, не у квартиры жителя (замороженный архив);
  // в списке (только отгруженные или у жителя) canAssign у admin обязателен до жителя.
  if (view.canTake && (!manager || view.responsible !== null || accepted)) return false;
  if (view.canAssign && (session.role !== 'admin' || accepted)) return false;
  if (!withShare && session.role === 'admin' && !accepted && !view.canAssign) return false;
  if (view.canIssue !== (view.blocker === null)) return false;
  if (view.canIssue && (!owner || accepted)) return false;
  if (
    view.canRevoke &&
    (!owner || view.invitation === null || view.invitation.revokedAt !== null || accepted)
  )
    return false;
  if (
    view.usable &&
    (!view.canIssue || view.invitation === null || view.invitation.revokedAt !== null)
  )
    return false;
  // Ссылка — только ответственному менеджеру и только к существующему приглашению.
  if (Object.hasOwn(view, 'share') && (!owner || view.invitation === null || !shareOk(view.share)))
    return false;
  return true;
}

function scopeOk(result: Rec, payload: StaffPayload, session: StaffSession) {
  return (
    record(session) &&
    STAFF_ROLES.includes(session.role as string) &&
    text(session.actorId) &&
    text(payload?.objectId) &&
    result.objectId === payload!.objectId &&
    result.actorId === session.actorId &&
    result.role === session.role &&
    revision(result.revision)
  );
}

function overviewOk(result: unknown, payload: StaffPayload, session: StaffSession) {
  if (
    !exactKeys(result, [
      'objectId',
      'actorId',
      'role',
      'revision',
      'lifetimes',
      'managers',
      'myContactsMissing',
      'rows',
    ]) ||
    !scopeOk(result, payload, session)
  )
    return false;
  const lifetimes = result.lifetimes;
  if (
    !exactKeys(lifetimes, Object.keys(INVITATION_LIFETIMES)) ||
    Object.entries(INVITATION_LIFETIMES).some(([key, label]) => lifetimes[key] !== label)
  )
    return false;
  if (
    !Array.isArray(result.managers) ||
    !result.managers.every(
      (m: unknown) =>
        exactKeys(m, ['id', 'name', 'hasContacts']) &&
        text(m.id) &&
        text(m.name) &&
        bool(m.hasContacts),
    ) ||
    new Set(result.managers.map((m: Rec) => m.id)).size !== result.managers.length
  )
    return false;
  if (!bool(result.myContactsMissing) || (session.role !== 'manager' && result.myContactsMissing))
    return false;
  if (!Array.isArray(result.rows)) return false;
  if (new Set(result.rows.map((row: Rec | null) => row?.rowId)).size !== result.rows.length)
    return false;
  return result.rows.every((row: unknown) =>
    viewOk(row, { objectId: payload!.objectId, session, withShare: false }),
  );
}

function apartmentOk(result: unknown, payload: StaffPayload, session: StaffSession) {
  if (!record(result) || !text(payload?.rowId) || result.rowId !== payload!.rowId) return false;
  if (!scopeOk(result, payload, session)) return false;
  const { actorId, role, revision: rev, ...view } = result;
  void actorId;
  void role;
  void rev;
  return viewOk(view, { objectId: payload!.objectId, session, withShare: true });
}

// Для прочих имён — true: этот шов отвечает только за два запроса сотрудника.
export function staffInvitationResponseMatches(
  name: string,
  result: unknown,
  payload: StaffPayload,
  session: StaffSession,
) {
  if (name === 'getInvitationOverview') return overviewOk(result, payload, session);
  if (name === 'getApartmentInvitation') return apartmentOk(result, payload, session);
  return true;
}
