import type { CabinetState, ResidentInvitation, Row, Template } from '../types/domain.ts';
import type { ResidentDirectory } from './directory.ts';
import { safePointReason } from '../api/pairing-pause.ts';
// Правила приглашения жителя (UC-19) — перенос inviteBlocker, invitationStatus,
// developerHandoffState и navState прототипа v8.12 на поля строки реестра ЛК.
// Чистые функции: используются эмулятором API ЛК (а в продукте — Go-сервером).
import { activeChange, pendingVersionDecision } from '../template-versions.ts';

export const INVITATION_LIFETIMES: Readonly<Record<string, string>> = Object.freeze({
  week: 'Неделя',
  month: 'Месяц',
  halfyear: 'Полгода',
  year: 'Год',
});
export const RECEIPT_TTL_MS = 10 * 60 * 1000;

export const invitationReasons: Readonly<Record<string, string>> = Object.freeze({
  VERSION_DECISION_PENDING: 'Требуется решение инженера по новой версии',
  CHANGE_WORK_ACTIVE: 'Завершите доработки по новой версии',
  NO_INVITE_RIGHTS: 'Нет права выдавать приглашения в этом объекте',
  TAKE_APARTMENT_FIRST: 'Сначала возьмите квартиру себе (кнопка «Взять себе»)',
  NO_RESPONSIBLE: 'Сначала назначьте ответственного менеджера',
  ALREADY_RECEIVED: 'Квартира уже передана жителю',
  NOT_SHIPPED: 'Приглашение доступно после отгрузки застройщику',
  SERVICE_OPEN: 'Сначала закройте или отзовите сервисное обращение',
  KIT_NOT_READY: 'Комплект не готов к передаче жителю',
});

export const INVITE_ROLES = ['manager', 'dev'];

export function addLifetime(lifetime: unknown, from: number | string | Date) {
  const date = new Date(from);
  if (lifetime === 'week') date.setDate(date.getDate() + 7);
  else if (lifetime === 'month') date.setMonth(date.getMonth() + 1);
  else if (lifetime === 'halfyear') date.setMonth(date.getMonth() + 6);
  else if (lifetime === 'year') date.setMonth(date.getMonth() + 12);
  else return null;
  return date.getTime();
}

type Invitation = ResidentInvitation | null | undefined;

/** Кто действует: роль и id сессии, каталог шаблонов, справочник объекта. */
export interface InviteContext {
  role?: string;
  actorId?: string;
  catalog?: Template[];
  directory: Pick<ResidentDirectory, 'managers'>;
}

const expired = (invitation: Invitation, now: number) =>
  Boolean(invitation?.expiresAt) && now >= new Date(invitation!.expiresAt!).getTime();

export function currentInvitation(state: CabinetState, rowId: string) {
  return (state.residentInvitations || []).find((item) => item.rowId === rowId && !item.replacedAt);
}

export function managerOf(directory: Pick<ResidentDirectory, 'managers'>, row: Row) {
  return directory.managers.find((m) => m.id === row?.responsible && m.active) || null;
}

const decisionPending = (row: Row, catalog: Template[] | undefined) =>
  Boolean(!row.resident && pendingVersionDecision(row, catalog as Template[]));
const changeActive = (row: Row) => Boolean(!row.resident && activeChange(row));

// inviteBlocker прототипа: { reason, message } или null. Порядок проверок сохранён.
export function inviteBlocker(row: Row, { role, actorId, catalog, directory }: InviteContext) {
  const block = (reason: string, message = invitationReasons[reason]) => ({ reason, message });
  if (!row) return block('NO_INVITE_RIGHTS');
  if (!row.service && decisionPending(row, catalog)) return block('VERSION_DECISION_PENDING');
  if (!row.service && changeActive(row)) return block('CHANGE_WORK_ACTIVE');
  if (!INVITE_ROLES.includes(role as string)) return block('NO_INVITE_RIGHTS');
  const responsible = managerOf(directory, row);
  const me = directory.managers.find((m) => m.id === actorId && m.member);
  const owner = role === 'manager' && me && row.responsible === actorId;
  if (!owner) {
    if (responsible) {
      return block(
        'NOT_RESPONSIBLE',
        `Приглашениями квартиры управляет ответственный менеджер: ${responsible.name}`,
      );
    }
    return block(role === 'manager' ? 'TAKE_APARTMENT_FIRST' : 'NO_RESPONSIBLE');
  }
  if (row.resident) return block('ALREADY_RECEIVED');
  if (!row.shipped) return block('NOT_SHIPPED');
  if (row.service) return block('SERVICE_OPEN');
  if (!row.sealed || safePointReason(null, row) || row.problem || (row.started && !row.paused)) {
    return block('KIT_NOT_READY');
  }
  return null;
}

export function isInvitationOwner(row: Row, { role, actorId, directory }: InviteContext) {
  return (
    role === 'manager' &&
    Boolean(directory.managers.find((m) => m.id === actorId && m.member)) &&
    row?.responsible === actorId
  );
}

// invitationStatus прототипа.
export function invitationStatus(
  row: Row,
  invitation: Invitation,
  catalog: Template[] | undefined,
  now: number,
) {
  const s = (key: string, label: string, color: string, filterKey = key) => ({
    key,
    label,
    color,
    filterKey,
  });
  if (row.resident) return s('accepted', 'Принято жителем', 'green');
  if (!invitation) return s('none', 'Не сформировано', 'gray');
  if (invitation.revokedAt) return s('revoked', 'Отозвано', 'gray');
  if (expired(invitation, now)) return s('expired', 'Срок истёк', 'red');
  if (row.service) {
    return s('suspended_service', 'Приостановлено · сервис', 'yellow', 'suspended');
  }
  return s('active', 'Сформировано', 'blue');
}

// developerHandoffState прототипа (зависит от актора через inviteBlocker).
export function handoffState(
  row: Row,
  invitation: Invitation,
  context: InviteContext,
  now: number,
) {
  if (row.resident) return 'archive';
  if (row.service) return 'service';
  if (inviteBlocker(row, context)) return 'blocked';
  if (!invitation || invitation.revokedAt || expired(invitation, now)) return 'inviteNeeded';
  return 'inviteWaiting';
}

export function usableInvitation(
  row: Row,
  invitation: Invitation,
  context: InviteContext,
  now: number,
) {
  return Boolean(
    !inviteBlocker(row, context) &&
      invitation &&
      !invitation.revokedAt &&
      !expired(invitation, now),
  );
}

// Идут работы (NP-20): сервис, применение обновления, решение инженера, возврат в работу.
export const worksInProgress = (row: Row, catalog: Template[] | undefined) =>
  Boolean(row.service || changeActive(row) || row.rework || decisionPending(row, catalog));

const kitNotReady = (row: Row) =>
  Boolean(!row.sealed || safePointReason(null, row) || row.problem || (row.started && !row.paused));

// navState прототипа: состояние публичной страницы по найденному приглашению.
export function navigationState(
  row: Row | null | undefined,
  invitation: Invitation,
  catalog: Template[] | undefined,
  now: number,
) {
  if (!row || !invitation) return 'NP-01';
  if (row.resident) return 'NP-40';
  if (invitation.replacedAt || invitation.revokedAt) {
    return invitation.revokedBy?.kind === 'resident' && !invitation.replacedAt ? 'NP-12' : 'NP-11';
  }
  if (expired(invitation, now)) return 'NP-10';
  if (!row.shipped) return 'NP-21';
  if (worksInProgress(row, catalog)) return 'NP-20';
  if (kitNotReady(row)) return 'NP-21';
  if (invitation.receipt) {
    return new Date(invitation.receipt.expiresAt).getTime() > now ? 'NP-31' : 'NP-32';
  }
  return 'NP-30';
}

// Блокировка получения дома по ссылке получения (эмуляция PWA): та же логика, что и страница.
export function receiptState(
  row: Row | null | undefined,
  invitation: Invitation,
  catalog: Template[] | undefined,
  now: number,
) {
  const state = navigationState(row, invitation, catalog, now);
  if (state === 'NP-31') return 'ready';
  if (state === 'NP-32' || state === 'NP-30') return 'receipt-expired';
  return state;
}

export function invitationExpiryText(
  invitation: { expiresAt?: string | number | null } | null | undefined,
  timeZone = 'Europe/Moscow',
) {
  return invitation?.expiresAt
    ? `Действует до ${new Date(invitation.expiresAt).toLocaleString('ru-RU', { timeZone })}`
    : 'Срок действия не ограничен';
}

// residentInviteText прототипа (дословно, включая «PWA Салют» — см. inventory D-разделы).
export function residentInviteText({
  address,
  number,
  link,
  expiryText,
}: {
  address: string;
  number: unknown;
  link: string;
  expiryText: string;
}) {
  return [
    'Ваш умный дом',
    '',
    address,
    `Квартира ${number}`,
    '',
    'Откройте страницу получения дома:',
    link,
    '',
    'Проверьте адрес и номер квартиры и нажмите «Да, это моя квартира».',
    'На странице появится ссылка получения дома, действующая 10 минут. Откройте её, авторизуйтесь в PWA Салют и получите дом.',
    'Если 10 минут прошли, снова откройте страницу и запросите новую ссылку.',
    '',
    `${expiryText}.`,
  ].join('\n');
}
