// DTO приглашений жителя для сотрудника застройщика (UC-19): ответы
// getInvitationOverview (POST /queries/resident-invitations) и getApartmentInvitation
// (POST /queries/apartment-invitation). Форма — из проверки клиента
// api/staff-invitation-contract.ts: лишние ключи отвергаются, поэтому поля обязательны.

/** Статус приглашения (invitationStatus): key → [label, color, filterKey] фиксированы. */
export interface InvitationStatusView {
  key: 'accepted' | 'none' | 'revoked' | 'expired' | 'suspended_service' | 'active';
  label: string;
  color: 'green' | 'gray' | 'red' | 'yellow' | 'blue';
  filterKey: 'accepted' | 'none' | 'revoked' | 'expired' | 'suspended' | 'active';
}

/** Состояние передачи квартиры (developerHandoffState). */
export type InvitationHandoff =
  | 'inviteNeeded'
  | 'inviteWaiting'
  | 'blocked'
  | 'service'
  | 'archive';

/** Причина недоступности выдачи (inviteBlocker); NOT_RESPONSIBLE — текст с именем. */
export interface InvitationBlocker {
  reason: string;
  message: string;
}

export interface InvitationResponsible {
  id: string;
  name: string;
  hasContacts: boolean;
  isMe: boolean;
}

/** Приглашение без токенов: даты ISO, null — нет срока/не отозвано. */
export interface InvitationSummary {
  lifetime: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  revokedByResident: boolean;
}

/** Ссылка жителя: только «#/resident/<token>»; только ответственному менеджеру в карточке. */
export interface InvitationShare {
  url: string;
  address: string;
  timeZone: string;
}

/** Строка списка / тело карточки. */
export interface InvitationView {
  objectId: string;
  rowId: string;
  number: string;
  status: InvitationStatusView;
  handoff: InvitationHandoff;
  blocker: InvitationBlocker | null;
  responsible: InvitationResponsible | null;
  canTake: boolean;
  canAssign: boolean;
  canIssue: boolean;
  canRevoke: boolean;
  usable: boolean;
  invitation: InvitationSummary | null;
  serviceOpen: boolean;
}

interface StaffScope {
  objectId: string;
  actorId: string;
  role: 'manager' | 'admin';
  revision: number;
}

/** Ответ getInvitationOverview. */
export interface InvitationOverview extends StaffScope {
  /** Подписи сроков: week, month, halfyear, year. */
  lifetimes: Record<string, string>;
  managers: Array<{ id: string; name: string; hasContacts: boolean }>;
  myContactsMissing: boolean;
  rows: InvitationView[];
}

/** Ответ getApartmentInvitation. */
export type ApartmentInvitationView = StaffScope & InvitationView & { share?: InvitationShare };
