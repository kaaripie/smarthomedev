// Маршруты операций отгрузки в API кабинета (без зависимостей – безопасно для публичной сборки).
// Транспорт кабинета: все операции – POST JSON с X-CSRF-Token; '/commands/*' – изменение
// (ответ обязан содержать revision, 5xx/408 – «результат неизвестен»), остальное – чтение.
// role/actorId в теле не передаются: сервер берёт их из сессии.
export const shipmentRoutes = Object.freeze({
  listShipmentCandidates: '/shipments/candidates',
  listShipments: '/shipments/history',
  checkShipment: '/previews/shipment',
  createShipment: '/commands/create-shipment',
});

// Поля тела запроса по операциям (контракт для Go-сервера и контрактного стенда).
export const shipmentRequestFields = Object.freeze({
  listShipmentCandidates: ['objectId'],
  listShipments: ['objectId'],
  checkShipment: ['objectId', 'apartmentIds'],
  createShipment: [
    'objectId',
    'apartmentIds',
    'agreedApartmentIds',
    'date',
    'basis',
    'idempotencyKey',
  ],
} as const);

// HTTP-статусы ошибок формата { error: { code, reason, message, details } }.
export const shipmentErrorStatus = Object.freeze({
  AUTH_REQUIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  VALIDATION: 422,
});
