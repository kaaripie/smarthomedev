// Правила доступа UC-01 (прототип v8.12, действуют последние определения функций proto.js):
// me/admin/has/side (раздел 1), objects/access (L156), matrixLevel/matrixRead (L1000–1001),
// canReadUsers/canReadAccount (L1006–1007), canSee/canAdd/canManage/manageableRoles (L687),
// canUseRegistry/canSeePool (L1041–1042), teamCanEdit (L1053), навигация render (L170).
// Модуль чистый: используется эмулятором ЛК и задаёт поведение для Go-сервера.
// UI не вызывает эти функции напрямую – получает рассчитанные сервером разрешения через API ЛК.
import { ROLE_LABELS, matrixLevel } from './access-matrix.ts';
import { DEVELOPER_SIDE_ROLES, EXTERNAL_ROLES as EXTERNAL_ROLE_IDS } from '../api/types/session.ts';

import type { CabinetState, Person, Role } from '../types/domain.ts';

/** Контекст запроса: состояние, текущий аккаунт и выбранный объект. */
export interface AccessContext {
  state: CabinetState;
  me: Person | null;
  objectId: string;
}

/** Роль операции и роли аккаунта доверенной сессии. */
export type RoleClaim = { role?: Role | string; roles?: readonly (Role | string)[] };

export const texts = Object.freeze({
  noObjectsOption: 'Нет доступных объектов',
  objectSeparator: '──────────',
  addObject: '＋ Добавить объект',
  inactiveTitle: 'Аккаунт деактивирован',
  inactiveHint: 'Выберите другой демо-вход.',
  noAccessTitle: 'Нет доступных объектов',
  noAccessHint: 'Обратитесь к Администратору.',
  usersForbiddenTitle: 'Нет доступа',
  usersForbiddenHint: 'Просмотр команды недоступен.',
  registryForbiddenTitle: 'Нет доступа',
  registryForbiddenHint: 'Реестр доступен администратору и РП интегратора.',
  profileCrumb: 'Профиль',
});

export const SECTION_LABELS = Object.freeze({
  apartments: 'Квартиры',
  templates: 'Шаблоны',
  shipments: 'Отгрузки',
  works: 'Работы',
  users: 'Пользователи',
  info: 'Об объекте',
  hotel: 'Помещения',
});

// Страницы, не требующие доступа к выбранному объекту (render, L170).
export const GLOBAL_PAGES: readonly string[] = Object.freeze(['profile', 'about', 'allpeople']);
// Страницы, доступные на гостиничном объекте; остальные показывают экран «Помещения».
export const HOTEL_PAGES: readonly string[] = Object.freeze(['hotel', 'users', 'info']);

// Р-137: Администратор – сотрудник застройщика (бывшая роль «РП застройщика» слита с ним).
// Сторона аккаунта (команды, пул сотрудников, совмещение ролей) – по организации.
// Внешняя проекция (только отгруженные квартиры, без внутренней кухни интегратора, Р-95) –
// только у менеджера: Администратор видит ход работ интегратора, но только читает.
const DEVELOPER_ROLES: readonly string[] = DEVELOPER_SIDE_ROLES;
const EXTERNAL_ROLES: readonly string[] = EXTERNAL_ROLE_IDS;
export const isExternalRole = (role: unknown) => EXTERNAL_ROLES.includes(role as string);
// Кого заводит и ведёт каждая управляющая роль (Р-118).
export const ADMIN_STAFF_ROLES: readonly Role[] = Object.freeze(['manager', 'rp']);
export const RP_STAFF_ROLES: readonly Role[] = Object.freeze(['rp', 'engineer', 'tech']);

export const side = (person: Person) =>
  person.roles.some((role) => DEVELOPER_ROLES.includes(role)) ? 'developer' : 'integrator';

// proto allow('engineer') = access() && me().roles.includes('engineer'): инженер — любая из ролей
// аккаунта, порядок и «основная» роль значения не имеют; admin без engineer не наследует.
// Смешанная с застройщиком (admin/manager) учётная запись — fail closed: в 8.12 такую комбинацию
// форма сотрудника не сохраняет («Не смешивайте роли сторон»), из старого хранилища она прав
// не получает. roles — только из учётной записи доверенной сессии, не из тела запроса.
// Без roles (прямой вызов серверного метода) — по role операции. Доступ к объекту проверяет
// вызывающий слой (resolve адаптера / allowEngineer).
export function engineerCapable({ role, roles }: RoleClaim = {}) {
  if (Array.isArray(roles))
    return roles.includes('engineer') && !roles.some((item) => DEVELOPER_ROLES.includes(item));
  return role === 'engineer';
}

// Р-02, Р-106: фонд квартир (ручное создание, импорт XLSX) и назначение шаблона квартирам –
// Администратор и инженер интегратора. Шаблоны пишет только инженер (engineerCapable).
const adminOnlyDeveloper = (roles: readonly string[]) =>
  roles.includes('admin') && roles.every((item) => DEVELOPER_ROLES.includes(item));
export function apartmentFundCapable({ role, roles }: RoleClaim = {}) {
  if (Array.isArray(roles)) return adminOnlyDeveloper(roles) || engineerCapable({ roles });
  return role === 'admin' || role === 'engineer';
}
export const templateAssignCapable = apartmentFundCapable;

// Роли, дающие права: у смешанной с застройщиком записи действуют только роли застройщика
// (fail closed для ролей интегратора; side() такую запись тоже относит к застройщику).
export const effectiveRoles = <R extends string>(roles: readonly R[] = []) =>
  roles.some((item) => DEVELOPER_ROLES.includes(item))
    ? roles.filter((item) => DEVELOPER_ROLES.includes(item))
    : roles;

// proto mayAssignWorker = side(me())==='integrator' && (allow('rp') || allow('engineer')).
// Р-137: Администратор (сторона застройщика) наладчиков не назначает.
export function workerAssignCapable({ role, roles }: RoleClaim = {}) {
  if (Array.isArray(roles))
    return (
      !roles.some((item) => DEVELOPER_ROLES.includes(item)) &&
      roles.some((item) => ['rp', 'engineer'].includes(item))
    );
  return ['rp', 'engineer'].includes(role as string);
}

// Контекст запроса: состояние, текущий аккаунт и выбранный объект.
export function context(state: CabinetState, actorId: string, objectId = ''): AccessContext {
  const me = state.people.find((person) => person.id === actorId) || null;
  return { state, me, objectId };
}

const isAdmin = (ctx: AccessContext) => Boolean(ctx.me?.roles.includes('admin'));
const ownsRole = (ctx: AccessContext, role: Role) => Boolean(ctx.me?.roles.includes(role));

// objects(): неактивный – пусто; Администратор – все объекты; остальные – назначенные.
export function availableObjects(ctx: AccessContext) {
  if (!ctx.me?.active) return [];
  return ctx.state.objects.filter((o) => isAdmin(ctx) || ctx.me!.objects.includes(o.id));
}

export const hasObjectAccess = (ctx: AccessContext) =>
  availableObjects(ctx).some((o) => o.id === ctx.objectId && ctx.objectId);

// allow('engineer') целиком: активный аккаунт, доступный объект, роль инженера стороны интегратора.
export const allowEngineer = (ctx: AccessContext) =>
  Boolean(ctx.me?.active && hasObjectAccess(ctx) && engineerCapable({ roles: ctx.me!.roles }));

export const level = (ctx: AccessContext, key: string) =>
  matrixLevel(ctx.me, key, hasObjectAccess(ctx));
export const canRead = (ctx: AccessContext, key: string) => level(ctx, key) >= 1;
export const canWrite = (ctx: AccessContext, key: string) => level(ctx, key) >= 2;

export const canReadUsers = (ctx: AccessContext) => canRead(ctx, 'object_users');
export const canViewTemplates = (ctx: AccessContext) => canRead(ctx, 'templates');

export function canUseRegistry(ctx: AccessContext) {
  // Смешанная запись старого хранилища не может совмещать пулы двух сторон.
  const roles = ctx.me?.roles;
  if (!Array.isArray(roles) || roles.length !== effectiveRoles(roles).length) return false;
  return Boolean(ctx.me?.active && (isAdmin(ctx) || (hasObjectAccess(ctx) && ownsRole(ctx, 'rp'))));
}

// Р-137: Администратор видит свою сторону (администраторы, менеджеры) и РП интегратора;
// РП и инженер интегратора – сторону интегратора. Команды сторон взаимно не видны (Р-92).
const adminVisible = (person: Person) =>
  side(person) === 'developer' || person.roles.includes('rp');
// Сотрудник, которого ведёт Администратор: менеджер или РП интегратора, не администратор.
const adminStaff = (person: Person) =>
  !person.roles.includes('admin') && person.roles.some((role) => ADMIN_STAFF_ROLES.includes(role));
const integratorStaff = (person: Person) => side(person) === 'integrator';

export function canSee(ctx: AccessContext, person: Person) {
  return (
    (isAdmin(ctx) && adminVisible(person)) ||
    ((ownsRole(ctx, 'rp') || ownsRole(ctx, 'engineer')) && integratorStaff(person)) ||
    person.id === ctx.me?.id
  );
}

// Включить в команду объекта: Администратор – менеджеров и РП интегратора, РП – сотрудников
// интегратора (инженеров, наладчиков, РП) в доступные ему объекты.
export function canAdd(ctx: AccessContext, person: Person) {
  return (isAdmin(ctx) && adminStaff(person)) || (ownsRole(ctx, 'rp') && integratorStaff(person));
}

export function canManage(ctx: AccessContext, person: Person) {
  return (
    (isAdmin(ctx) && adminStaff(person)) ||
    (ownsRole(ctx, 'rp') && integratorStaff(person) && !person.roles.includes('rp'))
  );
}

// Роли, которые актор назначает в реестре сотрудников (Р-118).
export function manageableRoles(ctx: AccessContext): Role[] {
  if (isAdmin(ctx)) return [...ADMIN_STAFF_ROLES];
  if (ownsRole(ctx, 'rp')) return [...RP_STAFF_ROLES];
  return [];
}

// Карточку сотрудника в реестре (данные, роли, объекты, деактивация, восстановление) ведут:
// Администратор – менеджеров и РП интегратора; РП интегратора – сотрудников интегратора.
// Себя никто не редактирует.
export function canEditEmployee(ctx: AccessContext, person: Person) {
  if (!ctx.me?.active || person.id === ctx.me.id) return false;
  return (isAdmin(ctx) && adminStaff(person)) || (ownsRole(ctx, 'rp') && integratorStaff(person));
}

// Роли в фильтре списков сотрудников – роли видимой актору части команды.
export function visibleRoleIds(ctx: AccessContext): Role[] {
  if (isAdmin(ctx)) return ['admin', 'manager', 'rp'];
  if (ownsRole(ctx, 'rp') || ownsRole(ctx, 'engineer')) return [...RP_STAFF_ROLES];
  return [];
}

export function canSeePool(ctx: AccessContext, person: Person) {
  if (isAdmin(ctx)) return adminVisible(person);
  if (ownsRole(ctx, 'rp')) return integratorStaff(person);
  return false;
}

export function canReadAccount(ctx: AccessContext, person: Person) {
  return Boolean(
    person &&
      canRead(ctx, 'account_roles') &&
      // Р-137: Администратор читает аккаунты своей стороны и РП интегратора на любом объекте.
      ((isAdmin(ctx) && canSee(ctx, person)) ||
        (hasObjectAccess(ctx) &&
          person.active &&
          person.objects.includes(ctx.objectId) &&
          canSee(ctx, person))),
  );
}

export function teamCanEdit(ctx: AccessContext, person: Person, initial: unknown) {
  if (!person.active || !canSeePool(ctx, person)) return false;
  if (initial) return canManage(ctx, person);
  return canAdd(ctx, person) && !person.roles.includes('admin');
}

// Разделы выбранного объекта в порядке меню (render, L170). Нет объектов – пустое меню.
export function sections(ctx: AccessContext) {
  if (!availableObjects(ctx).length) return [];
  const object = ctx.state.objects.find((o) => o.id === ctx.objectId);
  const ids =
    object?.type === 'hotel'
      ? ['hotel', ...(canReadUsers(ctx) ? ['users'] : []), 'info']
      : [
          'apartments',
          ...(canViewTemplates(ctx) ? ['templates'] : []),
          ...(isAdmin(ctx) || ownsRole(ctx, 'rp') ? ['shipments'] : []),
          ...((['admin', 'rp', 'engineer'] as const).some((role) => ownsRole(ctx, role))
            ? ['works']
            : []),
          ...(canReadUsers(ctx) ? ['users'] : []),
          'info',
        ];
  return ids.map((id) => ({ id, label: SECTION_LABELS[id as keyof typeof SECTION_LABELS] }));
}

// Выбор объекта при смене демо-входа: сохранить текущий, если доступен, иначе первый (switchActor).
export function resolveObjectId(ctx: AccessContext, preferred: string | undefined) {
  const list = availableObjects(ctx);
  return list.some((o) => o.id === preferred) ? preferred : list[0]?.id || '';
}

// Какой экран показать вместо запрошенной страницы (render, L170).
export function screenFor(ctx: AccessContext, page: string) {
  const global = GLOBAL_PAGES.includes(page);
  if (!ctx.me?.active)
    return { screen: 'empty', title: texts.inactiveTitle, hint: texts.inactiveHint };
  if (!global && !hasObjectAccess(ctx))
    return { screen: 'empty', title: texts.noAccessTitle, hint: texts.noAccessHint };
  const object = ctx.state.objects.find((o) => o.id === ctx.objectId);
  if (!global && object?.type === 'hotel' && !HOTEL_PAGES.includes(page))
    return { screen: 'hotel' };
  if (page === 'users' && !canReadUsers(ctx))
    return { screen: 'empty', title: texts.usersForbiddenTitle, hint: texts.usersForbiddenHint };
  if (page === 'works' && !sections(ctx).some((s) => s.id === 'works'))
    return { screen: 'empty', title: texts.noAccessTitle, hint: texts.noAccessHint };
  if (page === 'allpeople' && !canUseRegistry(ctx))
    return {
      screen: 'empty',
      title: texts.registryForbiddenTitle,
      hint: texts.registryForbiddenHint,
    };
  return { screen: page };
}

export const initials = (name: string) =>
  name
    .split(' ')
    .map((part) => part[0])
    .slice(0, 2)
    .join('');

export const roleLabels = (roles: readonly Role[]) => roles.map((role) => ROLE_LABELS[role]);

// Подпись демо-входа: «ФИО · Роль + Роль»; в списке только активные аккаунты.
export const demoActors = (state: CabinetState) =>
  state.people
    .filter((person) => person.active)
    .map((person) => ({
      id: person.id,
      label: `${person.name} · ${roleLabels(person.roles).join(' + ')}`,
    }));
