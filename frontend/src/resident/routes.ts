// Маршруты приглашений жителя (UC-19) и ответственного менеджера в едином API кабинета
// (/api/cabinet/v1), в форме applicationRoutes. Без зависимостей, безопасно для HTTP-сборки.
// Все операции — POST JSON с X-CSRF-Token из сессии сотрудника. '/commands/*' изменяют
// данные, поэтому ответ обязан содержать revision. role, actorId и objectIds клиент
// не передаёт: сервер берёт аккаунт из сессии и проверяет доступ к objectId. Платформа УД
// стоит за API ЛК, браузер к ней напрямую не обращается.
export const residentInvitationRoutes = Object.freeze({
  getInvitationOverview: '/queries/resident-invitations',
  getApartmentInvitation: '/queries/apartment-invitation',
  getResidentAudit: '/queries/resident-audit',
  issueApartmentInvitation: '/commands/issue-apartment-invitation',
  revokeApartmentInvitation: '/commands/revoke-apartment-invitation',
  takeResponsibleApartments: '/commands/take-responsible-apartments',
  assignResponsibleManager: '/commands/assign-responsible-manager',
});

// Поля тела запроса (контракт для Go-сервера).
export const residentInvitationRequestFields = Object.freeze({
  getInvitationOverview: ['objectId'],
  getApartmentInvitation: ['objectId', 'rowId'],
  getResidentAudit: ['objectId'],
  issueApartmentInvitation: ['objectId', 'rowId', 'lifetime', 'replace', 'expectedRevision'],
  revokeApartmentInvitation: ['objectId', 'rowId', 'expectedRevision'],
  takeResponsibleApartments: ['objectId', 'rowIds', 'expectedRevision'],
  assignResponsibleManager: ['objectId', 'rowIds', 'managerId', 'expectedRevision'],
} as const);
