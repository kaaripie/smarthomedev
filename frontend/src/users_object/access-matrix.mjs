// Матрица доступа «роль × область» – дословный перенос ACCESS_MATRIX прототипа v8.12
// (proto.js, раздел 1, L13) с переопределением L14: rp.allpeople и dev.allpeople = «изменение».
// Матрица – грубый фильтр. Окончательные решения по сотрудникам принимают правила rules.mjs
// (canSee/canAdd/canManage/canUseRegistry/canReadAccount), как в прототипе.

export const ROLE_IDS = Object.freeze(['admin', 'rp', 'engineer', 'tech', 'dev', 'manager']);

export const ROLE_LABELS = Object.freeze({
  admin: 'Администратор',
  rp: 'РП интегратора',
  engineer: 'Инженер',
  tech: 'Наладчик',
  dev: 'РП застройщика',
  manager: 'Менеджер застройщика',
});

export const ACCESS = Object.freeze({ NONE: 'недоступен', READ: 'чтение', WRITE: 'изменение' });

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
export const GLOBAL_KEYS = Object.freeze([
  'allpeople',
  'account_roles',
  'create_object',
  'profile',
]);

const N = ACCESS.NONE,
  R = ACCESS.READ,
  W = ACCESS.WRITE;

// Порядок значений – как ACCESS_KEYS.
const rows = {
  admin: [W, R, N, W, R, W, R, R, R, N, N, R, W, W, W, R, N, R, W, W, W, W, R],
  rp: [R, R, N, W, R, W, R, R, R, N, N, R, W, W, W, R, N, R, W, R, W, N, R],
  engineer: [R, R, W, W, R, N, R, W, R, W, W, R, N, N, N, R, N, R, R, R, N, N, R],
  tech: [R, R, N, N, W, N, N, N, N, N, N, R, N, N, N, W, N, R, N, N, N, N, R],
  dev: [R, R, N, N, R, R, N, N, N, N, N, R, N, W, W, R, W, R, W, R, W, N, R],
  manager: [R, R, N, N, R, N, N, N, N, N, N, R, N, N, N, R, W, R, N, N, N, N, R],
};

export const ACCESS_MATRIX = Object.freeze(
  Object.fromEntries(
    ROLE_IDS.map((role) => [
      role,
      Object.freeze(Object.fromEntries(ACCESS_KEYS.map((key, i) => [key, rows[role][i]]))),
    ]),
  ),
);

const levelOf = { [N]: 0, [R]: 1, [W]: 2 };

// Уровень по набору ролей: максимум по ролям (совмещение ролей), 0 – недоступно.
export function roleLevel(roles, key) {
  if (!ACCESS_KEYS.includes(key)) return 0;
  return Math.max(0, ...(roles || []).map((role) => levelOf[ACCESS_MATRIX[role]?.[key]] ?? 0));
}

// matrixLevel прототипа: неактивный аккаунт – 0; неглобальный ключ без доступа к объекту – 0.
export function matrixLevel(account, key, hasObjectAccess) {
  if (!account?.active) return 0;
  if (!GLOBAL_KEYS.includes(key) && !hasObjectAccess) return 0;
  return roleLevel(account.roles, key);
}

export const levelName = (level) => (level >= 2 ? 'write' : level === 1 ? 'read' : 'none');
