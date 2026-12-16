// Маршруты сервиса (UC-18, Р-131) в API кабинета; без зависимостей. Начало сервиса –
// «Вернуть в работу» К9 (/commands/return-to-work), заявок и согласования нет.
// Транспорт кабинета: POST JSON с X-CSRF-Token; '/commands/*' – изменение (ответ содержит
// revision), остальное – чтение. role/actorId в теле не передаются: сервер берёт их из сессии.
export const serviceRequestRoutes = Object.freeze({
  getApartmentService: '/service-requests/apartment',
  completeServiceWork: '/commands/complete-service-work',
});

export const serviceRequestFields = Object.freeze({
  getApartmentService: ['objectId', 'apartmentId'],
  completeServiceWork: ['objectId', 'requestId', 'completion'],
} as const);
