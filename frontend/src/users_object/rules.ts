// Правила доступа UC-01 (прототип v8.12, действуют последние определения функций proto.js):
// me/admin/has/side (раздел 1), objects/access (L156), matrixLevel/matrixRead (L1000–1001),
// canReadUsers/canReadAccount (L1006–1007), canSee/canAdd/canManage/manageableRoles (L687),
// canUseRegistry/canSeePool (L1041–1042), teamCanEdit (L1053), навигация render (L170).
// Модуль чистый: используется эмулятором ЛК и задаёт поведение для Go-сервера.
// UI не вызывает эти функции напрямую – получает рассчитанные сервером разрешения через API ЛК.
import { ROLE_LABELS, matrixLevel } from './access-matrix.ts';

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
  registryForbiddenHint: 'Реестр доступен администратору и РП в пределах своей стороны.',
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

const DEVELOPER_ROLES: string[] = ['dev', 'manager'];

export const side = (person: Person) =>
  person.roles.some((role) => DEVELOPER_ROLES.includes(role)) ? 'developer' : 'integrator';

// proto allow('engineer') = access() && me().roles.includes('engineer'): инженер — любая из ролей
// аккаунта, порядок и «основная» роль значения не имеют; admin без engineer не наследует.
// Смешанная с застройщиком (dev/manager) учётная запись — fail closed: в 8.12 такую комбинацию
// форма сотрудника не сохраняет («Не смешивайте роли сторон»), из старого хранилища она прав
// не получает. roles — только из учётной записи доверенной сессии, не из тела запроса.
// Без roles (прямой вызов серверного метода) — по role операции. Доступ к объекту проверяет
// вызывающий слой (resolve адаптера / allowEngineer).
export function engineerCapable({ role, roles }: RoleClaim = {}) {
  if (Array.isArray(roles))
    return roles.includes('engineer') && !roles.some((item) => DEVELOPER_ROLES.includes(item));
  return role === 'engineer';
}

// Роли, дающие права: у смешанной с застройщиком записи действуют только роли застройщика
// (fail closed для ролей интегратора; side() такую запись тоже относит к застройщику).
export const effectiveRoles = <R extends string>(roles: readonly R[] = []) =>
  roles.some((item) => DEVELOPER_ROLES.includes(item))
    ? roles.filter((item) => DEVELOPER_ROLES.includes(item))
    : roles;

// proto mayAssignWorker = side(me())==='integrator' && (allow('rp') || allow('engineer')),
// allow('rp') = has('rp') = admin || rp.
export function workerAssignCapable({ role, roles }: RoleClaim = {}) {
  if (Array.isArray(roles))
    return (
      !roles.some((item) => DEVELOPER_ROLES.includes(item)) &&
      roles.some((item) => ['admin', 'rp', 'engineer'].includes(item))
    );
  return ['admin', 'rp', 'engineer'].includes(role as string);
}

// Контекст запроса: состояние, текущий аккаунт и выбранный объект.
export function context(state: CabinetState, actorId: string, objectId = ''): AccessContext {
  const me = state.people.find((person) => person.id === actorId) || null;
  return { state, me, objectId };
}

const isAdmin = (ctx: AccessContext) => Boolean(ctx.me?.roles.includes('admin'));
const hasRole = (ctx: AccessContext, role: Role) =>
  isAdmin(ctx) || Boolean(ctx.me?.roles.includes(role));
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
  return Boolean(
    ctx.me?.active &&
      (isAdmin(ctx) ||
        (hasObjectAccess(ctx) && ctx.me!.roles.some((role) => ['rp', 'dev'].includes(role)))),
  );
}

export function canSee(ctx: AccessContext, person: Person) {
  return (
    isAdmin(ctx) ||
    ((hasRole(ctx, 'rp') || ownsRole(ctx, 'engineer')) &&
      side(person) === 'integrator' &&
      !person.roles.includes('admin')) ||
    (hasRole(ctx, 'dev') && person.roles.includes('manager')) ||
    person.id === ctx.me?.id
  );
}

export function canAdd(ctx: AccessContext, person: Person) {
  if (isAdmin(ctx)) return !person.roles.includes('manager');
  return (
    (hasRole(ctx, 'rp') && side(person) === 'integrator' && !person.roles.includes('admin')) ||
    (hasRole(ctx, 'dev') && person.roles.includes('manager'))
  );
}

export function canManage(ctx: AccessContext, person: Person) {
  return (
    isAdmin(ctx) ||
    (hasRole(ctx, 'rp') &&
      side(person) === 'integrator' &&
      !person.roles.some((role) => ['rp', 'admin'].includes(role))) ||
    (hasRole(ctx, 'dev') && person.roles.includes('manager'))
  );
}

// Роли, которые актор может выдать при создании сотрудника. Р-111: сотрудников интегратора
// (РП, инженеры, наладчики) и РП застройщика создаёт администратор, менеджеров – РП застройщика.
// РП интегратора сотрудников не создаёт: он только собирает команду объекта из реестра (canAdd).
export function manageableRoles(ctx: AccessContext): Role[] {
  if (isAdmin(ctx)) return ['rp', 'engineer', 'tech', 'dev'];
  if (hasRole(ctx, 'dev')) return ['manager'];
  return [];
}

export function canSeePool(ctx: AccessContext, person: Person) {
  if (isAdmin(ctx)) return true;
  if (ownsRole(ctx, 'rp')) return side(person) === 'integrator' && !person.roles.includes('admin');
  return ownsRole(ctx, 'dev') && person.roles.includes('manager');
}

export function canReadAccount(ctx: AccessContext, person: Person) {
  return Boolean(
    person &&
      canRead(ctx, 'account_roles') &&
      (isAdmin(ctx) ||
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
          ...(hasRole(ctx, 'rp') || hasRole(ctx, 'dev') ? ['shipments'] : []),
          ...((['admin', 'rp', 'engineer', 'dev'] as const).some((role) => ownsRole(ctx, role))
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
