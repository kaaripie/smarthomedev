// Маршруты операций сервисных заявок (UC-18) в API кабинета; без зависимостей.
// Транспорт кабинета: POST JSON с X-CSRF-Token; '/commands/*' – изменение (ответ содержит
// revision), остальное – чтение. role/actorId в теле не передаются: сервер берёт их из сессии.
export const serviceRequestRoutes = Object.freeze({
  getApartmentService: '/service-requests/apartment',
  createServiceRequest: '/commands/create-service-request',
  approveServiceRequest: '/commands/approve-service-request',
  rejectServiceRequest: '/commands/reject-service-request',
  withdrawServiceRequest: '/commands/withdraw-service-request',
  startServiceWork: '/commands/start-service-work',
  completeServiceWork: '/commands/complete-service-work',
});

export const serviceRequestFields = Object.freeze({
  getApartmentService: ['objectId', 'apartmentId'],
  createServiceRequest: ['objectId', 'apartmentId', 'problem', 'place', 'idempotencyKey'],
  approveServiceRequest: ['objectId', 'requestId', 'comment'],
  rejectServiceRequest: ['objectId', 'requestId', 'comment'],
  withdrawServiceRequest: ['objectId', 'requestId'],
  startServiceWork: ['objectId', 'requestId'],
  completeServiceWork: ['objectId', 'requestId', 'completion', 'workTypes'],
} as const);
