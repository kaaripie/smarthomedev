// Сессия сотрудника: GET /api/cabinet/v1/session и поле session ответа /registry.
// Поля и проверки — adoptSession в api/http-application.ts.
import type { Role } from '../../types/domain.ts';

export type { Role } from '../../types/domain.ts';

/** Все роли кабинета: застройщик (admin, manager) и интегратор (rp, engineer, tech). */
export const ROLES = ['admin', 'rp', 'engineer', 'tech', 'manager'] as const;
/** Роли организации застройщика. Администратор – её сотрудник. */
export const DEVELOPER_SIDE_ROLES = ['admin', 'manager'] as const;
/** Роли внешней проекции (только отгруженные квартиры, без внутренней кухни интегратора). */
export const EXTERNAL_ROLES = ['manager'] as const;

/** Ответ GET /session. roles, если передан, содержит role. */
export interface SessionResponse {
  actorId: string;
  role: Role;
  roles?: Role[];
  displayName: string;
  csrfToken: string;
}

/** Подтверждённая сессия, которую адаптер отдаёт экранам (без csrfToken). */
export type Session = Omit<SessionResponse, 'csrfToken'>;

/**
 * Поля полномочий, которые HTTP-клиент вырезает из тела любого запроса: сервер берёт
 * аккаунт из cookie-сессии и не доверяет этим полям.
 */
export const IDENTITY_FIELDS = ['role', 'actorId', 'objectIds', 'displayName', 'roles'] as const;
