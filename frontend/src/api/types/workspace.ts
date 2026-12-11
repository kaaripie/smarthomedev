// Рабочее пространство кабинета: ответ POST /api/cabinet/v1/queries/workspace (getWorkspace).
// Поля — производитель эмулятора (workspace() в users_object/methods.ts) и спецификация
// users_object/contract.ts; HTTP-клиент проверяет revision, account.id, role и selectedObjectId,
// экран (validateWorkspace в cabinet-route.ts) — наличие account/objects/sections/profileMenu.
import type { Role } from './session.ts';

/** Уровень доступа ключа ACCESS_MATRIX. */
export type AccessLevel = 'none' | 'read' | 'write';

export interface WorkspaceAccount {
  id: string;
  displayName: string;
  email?: string;
  initials: string;
  roles: Role[];
  roleLabels: string[];
  side: 'developer' | 'integrator';
  active: boolean;
}

export interface WorkspaceObject {
  id: string;
  name: string;
  type: 'apt' | 'hotel';
}

export interface WorkspaceSection {
  id: 'apartments' | 'templates' | 'shipments' | 'users' | 'info' | 'hotel' | string;
  label: string;
}

export interface CabinetWorkspace {
  account: WorkspaceAccount;
  /** Основная роль: admin > rp > engineer > tech > dev > manager. */
  role: Role;
  /** Роль для операций реестра. */
  registryRole: 'admin' | 'rp' | 'engineer' | 'tech' | null;
  objects: WorkspaceObject[];
  /** Запрошенный objectId (как есть). */
  objectId?: string | null;
  /** objectId, если доступен, иначе null — никогда не подменяется. */
  selectedObjectId: string | null;
  defaultObjectId: string | null;
  objectPlaceholder: string | null;
  canCreateObject: boolean;
  sections: WorkspaceSection[];
  capabilities: Record<string, AccessLevel>;
  screen: { screen: string; title?: string; hint?: string };
  crumb: string;
  profileMenu: Array<{ id: string; label: string }>;
  revision: number;
}
