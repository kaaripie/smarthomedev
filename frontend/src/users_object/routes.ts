// Маршруты UC-01 в API кабинета (/api/cabinet/v1) в форме applicationRoutes. Без зависимостей –
// безопасно для HTTP-сборки. Все операции – POST JSON с X-CSRF-Token; '/commands/*' – изменение
// (ответ обязан содержать revision), остальное – чтение. role/actorId HTTP-клиент из тела вырезает:
// сервер берёт аккаунт из сессии (за API ЛК стоит УД).
export const usersObjectRoutes = Object.freeze({
  getWorkspace: '/queries/workspace',
  listObjectTeam: '/queries/object-team',
  getAccountRoles: '/queries/account-roles',
  getObjectInfo: '/queries/object-info',
  getProfile: '/queries/profile',
  revokeObjectAccess: '/commands/revoke-object-access',
  updateObjectInfo: '/commands/update-object-info',
  updateOrganizationContact: '/commands/update-organization-contact',
  updateClientContact: '/commands/update-client-contact',
  reserveObjectId: '/commands/reserve-object-id',
  createObject: '/commands/create-object',
  deleteObject: '/commands/delete-object',
  archiveObject: '/commands/archive-object',
  restoreObject: '/commands/restore-object',
  listEmployees: '/queries/employees',
  getEmployeeForm: '/queries/employee-form',
  getEmployeeAccess: '/queries/employee-access',
  getTeamDraft: '/queries/team-draft',
  previewTeamChanges: '/queries/team-changes-preview',
  createEmployee: '/commands/create-employee',
  updateEmployee: '/commands/update-employee',
  updateEmployeeAccess: '/commands/update-employee-access',
  deactivateEmployee: '/commands/deactivate-employee',
  restoreEmployee: '/commands/restore-employee',
  grantObjectAccess: '/commands/grant-object-access',
  applyTeamChanges: '/commands/apply-team-changes',
});

// Только демо-режим: список демо-входов. В HTTP-режиме – DEMO_DISABLED, в боевую сессию не входит.
export const usersObjectDemoOperations = Object.freeze(['listDemoAccounts']);

// Поля тела запроса (контракт для Go-сервера).
export const usersObjectRequestFields = Object.freeze({
  getWorkspace: ['objectId', 'page'],
  listObjectTeam: ['objectId', 'q', 'filterRole'],
  getAccountRoles: ['objectId', 'personId'],
  getObjectInfo: ['objectId'],
  getProfile: ['objectId'],
  revokeObjectAccess: ['objectId', 'personId', 'expectedRevision'],
  updateObjectInfo: ['objectId', 'name', 'address', 'customer', 'expectedRevision'],
  updateOrganizationContact: ['objectId', 'phone', 'email', 'hours', 'expectedRevision'],
  updateClientContact: ['name', 'phone', 'email', 'hours', 'expectedRevision'],
  reserveObjectId: ['expectedRevision'],
  createObject: ['objectId', 'type', 'name', 'address', 'customer', 'expectedRevision'],
  deleteObject: ['objectId', 'expectedRevision'],
  archiveObject: ['objectId', 'expectedRevision'],
  restoreObject: ['objectId', 'expectedRevision'],
  // Роли сотрудника передаются как accountRoles: поле roles HTTP-клиент вырезает как identity.
  listEmployees: ['objectId', 'q', 'filterRole', 'state'],
  getEmployeeForm: ['objectId', 'personId'],
  getEmployeeAccess: ['objectId', 'personId'],
  getTeamDraft: ['objectId'],
  previewTeamChanges: ['objectId', 'changes'],
  createEmployee: ['objectId', 'givenName', 'surname', 'email', 'accountRoles', 'expectedRevision'],
  updateEmployee: [
    'objectId',
    'personId',
    'stamp',
    'givenName',
    'surname',
    'email',
    'accountRoles',
    'expectedRevision',
  ],
  updateEmployeeAccess: [
    'objectId',
    'personId',
    'signature',
    'accountRoles',
    'accessObjectIds',
    'expectedRevision',
  ],
  deactivateEmployee: ['objectId', 'personId', 'expectedRevision'],
  restoreEmployee: ['objectId', 'personId', 'accessObjectIds', 'expectedRevision'],
  grantObjectAccess: ['objectId', 'personIds', 'accessObjectIds', 'expectedRevision'],
  // Конкурентность – по отпечаткам: changes = [{ personId, include, signature }].
  applyTeamChanges: ['objectId', 'changes'],
} as const);
