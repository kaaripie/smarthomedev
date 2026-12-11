// Коды ошибок API кабинета. Источник — api/http-application.ts (HTTP-клиент) и доменные
// методы эмулятора (ApiError в api/demo.ts и областях).

/** Верхний класс ошибки по HTTP-статусу (клиент не доверяет бизнес-коду тела). */
export const HTTP_ERROR_CODES = {
  401: 'AUTH_REQUIRED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'VALIDATION',
} as const;

/** Коды, которые выставляет HTTP-клиент кабинета. */
export const CLIENT_ERROR_CODES = [
  'AUTH_REQUIRED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'VALIDATION',
  /** Иной не-2xx статус. */
  'HTTP',
  /** Клиент отклонил форму или область ответа. */
  'CONTRACT',
  /** Обрыв, таймаут, 408/5xx или ответ без revision при записи. */
  'OUTCOME_UNKNOWN',
  /** После OUTCOME_UNKNOWN: нужно явно перечитать данные. */
  'REFRESH_REQUIRED',
  'NETWORK',
  'CONFIG',
  /** Демооперация вызвана в HTTP-режиме. */
  'DEMO_DISABLED',
  /** Предметные reason, которые клиент поднимает в код (422 и 409 соответственно). */
  'INSTALLER_REQUIRED',
  'INSTALLER_LOCKED',
] as const;
export type ClientErrorCode = (typeof CLIENT_ERROR_CODES)[number];

/**
 * Доменные коды эмулятора (в продукте — reason/код тела ошибки Go-сервера). BLOCKED —
 * недопустимый шаг, не отдельный HTTP-статус; CORRUPT/STORAGE — повреждение или сбой
 * хранилища эмулятора; INTERRUPTED/OUTCOME_UNRESOLVED — долгая операция УД.
 */
export const DOMAIN_ERROR_CODES = [
  'VALIDATION',
  'BLOCKED',
  'CONFLICT',
  'FORBIDDEN',
  'NOT_FOUND',
  'CORRUPT',
  'STORAGE',
  'CONFIG',
  'INTERRUPTED',
  'OUTCOME_UNRESOLVED',
  'SERVICE_IN_WORK',
  'SERVICE_ALREADY_OPEN',
  'RESIDENT_ACCEPTED',
] as const;
export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number];

/** Коды публичной страницы жителя (resident/http-resident-api.ts). */
export const RESIDENT_PAGE_ERROR_CODES = [
  'CONFIG',
  'UNAVAILABLE',
  'RATE_LIMITED',
  'RECEIPT_UNAVAILABLE',
] as const;

/** Тело HTTP-ошибки: {error:{message, reason, details}}. */
export interface ApiErrorBody {
  error: {
    code?: string;
    message?: string;
    reason?: string;
    details?: unknown;
  };
}
