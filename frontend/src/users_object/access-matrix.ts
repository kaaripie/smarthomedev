// Матрица доступа «роль × область» – дословный перенос ACCESS_MATRIX прототипа v8.12
// (proto.js, раздел 1, L13) с переопределением L14: rp.allpeople = «изменение».
// Р-77: admin.shipments = «чтение» — отгрузку оформляет только РП интегратора.
// Р-137: роль dev («РП застройщика») слита с admin; admin – сотрудник застройщика: права dev,
// чтение хода работ интегратора, без рабочих действий интегратора (назначение наладчика,
// возврат в работу, сервис). Квартиры заводит и шаблоны назначает вместе с инженером (Р-02, Р-106). account_roles у rp –
// «изменение»: РП ведёт карточки сотрудников интегратора.
// Матрица – грубый фильтр. Окончательные решения по сотрудникам принимают правила rules.ts
// (canSee/canAdd/canManage/canUseRegistry/canReadAccount), как в прототипе.

import type { Role } from '../types/domain.ts';

export const ROLE_IDS: readonly Role[] = Object.freeze([
  'admin',
  'rp',
  'engineer',
  'tech',
  'manager',
]);

export const ROLE_LABELS: Readonly<Record<Role, string>> = Object.freeze({
  admin: 'Администратор',
  rp: 'РП интегратора',
  engineer: 'Инженер',
  tech: 'Наладчик',
  manager: 'Менеджер застройщика',
});

export const ACCESS = Object.freeze({ NONE: 'недоступен', READ: 'чтение', WRITE: 'изменение' });

export type AccessKey = (typeof ACCESS_KEYS)[number];
export type AccessLevel = (typeof ACCESS)[keyof typeof ACCESS];

export const ACCESS_KEYS = Object.freeze([
  'info',
  'apartments',
  'registry',
  'assign_worker',
  'commissioning',
  'shipments',
  'templates',
  'template_draft',
  'template_published',
  'template_manage',
  'template_assign',
  'service_list',
  'return_work',
  'service_create',
  'service_decide',
  'service_work',
  'invitations',
  'ready_snapshot',
  'object_users',
  'account_roles',
  'allpeople',
  'create_object',
  'profile',
]);

// Ключи, не зависящие от доступа к выбранному объекту (matrixLevel, L1000).
export const GLOBAL_KEYS: readonly string[] = Object.freeze([
  'allpeople',
  'account_roles',
  'create_object',
  'profile',
]);

const N = ACCESS.NONE,
  R = ACCESS.READ,
  W = ACCESS.WRITE;

// Порядок значений – как ACCESS_KEYS.
const rows: Record<Role, AccessLevel[]> = {
  admin: [W, W, N, N, R, R, R, R, R, N, W, R, N, N, W, R, W, R, W, W, W, W, R],
  rp: [R, R, N, W, R, W, R, R, R, N, N, R, W, W, W, R, N, R, W, W, W, N, R],
  engineer: [R, R, W, W, R, N, R, W, R, W, W, R, N, N, N, R, N, R, R, R, N, N, R],
  tech: [R, R, N, N, W, N, N, N, N, N, N, R, N, N, N, W, N, R, N, N, N, N, R],
  manager: [R, R, N, N, R, N, N, N, N, N, N, R, N, N, N, R, W, R, N, N, N, N, R],
};

export const ACCESS_MATRIX: Readonly<Record<Role, Readonly<Record<AccessKey, AccessLevel>>>> =
  Object.freeze(
    Object.fromEntries(
      ROLE_IDS.map((role) => [
        role,
        Object.freeze(Object.fromEntries(ACCESS_KEYS.map((key, i) => [key, rows[role][i]]))),
      ]),
    ) as Record<Role, Readonly<Record<AccessKey, AccessLevel>>>,
  );

const levelOf: Record<AccessLevel, number> = { [N]: 0, [R]: 1, [W]: 2 };

// Уровень по набору ролей: максимум по ролям (совмещение ролей), 0 – недоступно.
export function roleLevel(roles: readonly string[] | null | undefined, key: string): number {
  if (!isAccessKey(key)) return 0;
  return Math.max(
    0,
    ...(roles || []).map((role) => {
      const level = (ACCESS_MATRIX as Partial<Record<string, Record<AccessKey, AccessLevel>>>)[
        role
      ]?.[key];
      return (level !== undefined ? levelOf[level] : undefined) ?? 0;
    }),
  );
}

function isAccessKey(key: string): key is AccessKey {
  return (ACCESS_KEYS as readonly string[]).includes(key);
}

// matrixLevel прототипа: неактивный аккаунт – 0; неглобальный ключ без доступа к объекту – 0.
export function matrixLevel(
  account: { active?: boolean; roles?: readonly string[] } | null | undefined,
  key: string,
  hasObjectAccess: boolean,
): number {
  if (!account?.active) return 0;
  if (!GLOBAL_KEYS.includes(key) && !hasObjectAccess) return 0;
  return roleLevel(account.roles, key);
}

export const levelName = (level: number) => (level >= 2 ? 'write' : level === 1 ? 'read' : 'none');
