import type { Row } from '../types/domain.ts';
// Вкладки реестра застройщика (apartmentTabs/apartmentTabMatches прототипа v8.12, сторона developer).
// Состояние передачи (developerHandoffState) считает сервер ЛК в проекции приглашений:
// getInvitationOverview → rows[].handoff. Клиент его только сравнивает с вкладкой.
export const DEVELOPER_TABS = Object.freeze({
  work: 'В работе',
  all: 'Все',
  inviteNeeded: 'Выдать приглашение',
  inviteWaiting: 'Ждём жителя',
  blocked: 'Передача заблокирована',
  service: 'Сервис',
  archive: 'У жителя',
});

export const DEVELOPER_DEFAULT_TAB = 'work';

export type DeveloperTab = keyof typeof DEVELOPER_TABS;

export function developerTabMatches(
  row: Row,
  tab: DeveloperTab | string,
  view: { handoff?: string } | null | undefined,
) {
  if (tab === 'all') return true;
  if (!row.shipped) return false;
  if (tab === 'work') return !row.resident;
  if (tab === 'archive') return Boolean(row.resident);
  // Пока проекция приглашений не загружена, строку не относим ни к одной вкладке передачи.
  return Boolean(view) && !row.resident && view!.handoff === tab;
}
