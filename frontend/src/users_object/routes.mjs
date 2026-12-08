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
  updateClientContact: '/commands/update-client-contact',
  reserveObjectId: '/commands/reserve-object-id',
  createObject: '/commands/create-object',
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
  updateClientContact: ['name', 'phone', 'email', 'hours', 'expectedRevision'],
  reserveObjectId: ['expectedRevision'],
  createObject: ['objectId', 'type', 'name', 'address', 'customer', 'expectedRevision'],
});
