// Поиск и фильтр реестра стороны застройщика (apartmentSearchText / filter.invite прототипа).
// Работает только по ролевой проекции обзора приглашений: статус приглашения и имя
// ответственного. Токены и ссылки в обзор не входят и в поиск не попадают.

export const INVITATION_FILTERS = [
  ['all', 'Все статусы приглашения'],
  ['none', 'Не сформировано'],
  ['active', 'Сформировано'],
  ['suspended', 'Приостановлено'],
  ['expired', 'Срок истёк'],
  ['revoked', 'Отозвано'],
  ['accepted', 'Принято жителем'],
];

// invitationCell + responsibleOf(a)?.name || 'Не назначен' прототипа.
/** Строка обзора приглашений (getInvitationOverview), по которой ищет реестр застройщика. */
export interface InvitationSearchView {
  status?: { label?: string; filterKey?: string } | null;
  responsible?: { name?: string } | null;
}

export function residentSearchText(view: InvitationSearchView | null | undefined) {
  if (!view) return '';
  return [view.status?.label, view.responsible?.name || 'Не назначен'].filter(Boolean).join(' ');
}

// invitationKey(a) === filter.invite: оба «Приостановлено · …» относятся к suspended.
export function invitationMatches(
  view: InvitationSearchView | null | undefined,
  filter: string | null | undefined,
) {
  if (!filter || filter === 'all') return true;
  return Boolean(view) && view!.status?.filterKey === filter;
}
