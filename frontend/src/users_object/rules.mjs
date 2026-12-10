// Правила доступа UC-01 (прототип v8.12, действуют последние определения функций proto.js):
// me/admin/has/side (раздел 1), objects/access (L156), matrixLevel/matrixRead (L1000–1001),
// canReadUsers/canReadAccount (L1006–1007), canSee/canAdd/canManage/manageableRoles (L687),
// canUseRegistry/canSeePool (L1041–1042), teamCanEdit (L1053), навигация render (L170).
// Модуль чистый: используется эмулятором ЛК и задаёт поведение для Go-сервера.
// UI не вызывает эти функции напрямую – получает рассчитанные сервером разрешения через API ЛК.
import { ROLE_LABELS, matrixLevel } from './access-matrix.mjs';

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
export const GLOBAL_PAGES = Object.freeze(['profile', 'about', 'allpeople']);
// Страницы, доступные на гостиничном объекте; остальные показывают экран «Помещения».
export const HOTEL_PAGES = Object.freeze(['hotel', 'users', 'info']);

const DEVELOPER_ROLES = ['dev', 'manager'];

export const side = (person) =>
  person.roles.some((role) => DEVELOPER_ROLES.includes(role)) ? 'developer' : 'integrator';

// proto allow('engineer') = access() && me().roles.includes('engineer'): инженер — любая из ролей
// аккаунта, порядок и «основная» роль значения не имеют; admin без engineer не наследует.
// Смешанная с застройщиком (dev/manager) учётная запись — fail closed: в 8.12 такую комбинацию
// форма сотрудника не сохраняет («Не смешивайте роли сторон»), из старого хранилища она прав
// не получает. roles — только из учётной записи доверенной сессии, не из тела запроса.
// Без roles (прямой вызов серверного метода) — по role операции. Доступ к объекту проверяет
// вызывающий слой (resolve адаптера / allowEngineer).
export function engineerCapable({ role, roles } = {}) {
  if (Array.isArray(roles))
    return roles.includes('engineer') && !roles.some((item) => DEVELOPER_ROLES.includes(item));
  return role === 'engineer';
}

// Роли, дающие права: у смешанной с застройщиком записи действуют только роли застройщика
// (fail closed для ролей интегратора; side() такую запись тоже относит к застройщику).
export const effectiveRoles = (roles = []) =>
  roles.some((item) => DEVELOPER_ROLES.includes(item))
    ? roles.filter((item) => DEVELOPER_ROLES.includes(item))
    : roles;

// proto mayAssignWorker = side(me())==='integrator' && (allow('rp') || allow('engineer')),
// allow('rp') = has('rp') = admin || rp.
export function workerAssignCapable({ role, roles } = {}) {
  if (Array.isArray(roles))
    return (
      !roles.some((item) => DEVELOPER_ROLES.includes(item)) &&
      roles.some((item) => ['admin', 'rp', 'engineer'].includes(item))
    );
  return ['admin', 'rp', 'engineer'].includes(role);
}

// Контекст запроса: состояние, текущий аккаунт и выбранный объект.
export function context(state, actorId, objectId = '') {
  const me = state.people.find((person) => person.id === actorId) || null;
  return { state, me, objectId };
}

const isAdmin = (ctx) => Boolean(ctx.me?.roles.includes('admin'));
const hasRole = (ctx, role) => isAdmin(ctx) || Boolean(ctx.me?.roles.includes(role));
const ownsRole = (ctx, role) => Boolean(ctx.me?.roles.includes(role));

// objects(): неактивный – пусто; Администратор – все объекты; остальные – назначенные.
export function availableObjects(ctx) {
  if (!ctx.me?.active) return [];
  return ctx.state.objects.filter((o) => isAdmin(ctx) || ctx.me.objects.includes(o.id));
}

export const hasObjectAccess = (ctx) =>
  availableObjects(ctx).some((o) => o.id === ctx.objectId && ctx.objectId);

// allow('engineer') целиком: активный аккаунт, доступный объект, роль инженера стороны интегратора.
export const allowEngineer = (ctx) =>
  Boolean(ctx.me?.active && hasObjectAccess(ctx) && engineerCapable({ roles: ctx.me.roles }));

export const level = (ctx, key) => matrixLevel(ctx.me, key, hasObjectAccess(ctx));
export const canRead = (ctx, key) => level(ctx, key) >= 1;
export const canWrite = (ctx, key) => level(ctx, key) >= 2;

export const canReadUsers = (ctx) => canRead(ctx, 'object_users');
export const canViewTemplates = (ctx) => canRead(ctx, 'templates');

export function canUseRegistry(ctx) {
  // Смешанная запись старого хранилища не может совмещать пулы двух сторон.
  const roles = ctx.me?.roles;
  if (!Array.isArray(roles) || roles.length !== effectiveRoles(roles).length) return false;
  return Boolean(
    ctx.me?.active &&
      (isAdmin(ctx) ||
        (hasObjectAccess(ctx) && ctx.me.roles.some((role) => ['rp', 'dev'].includes(role)))),
  );
}

export function canSee(ctx, person) {
  return (
    isAdmin(ctx) ||
    ((hasRole(ctx, 'rp') || ownsRole(ctx, 'engineer')) &&
      side(person) === 'integrator' &&
      !person.roles.includes('admin')) ||
    (hasRole(ctx, 'dev') && person.roles.includes('manager')) ||
    person.id === ctx.me?.id
  );
}

export function canAdd(ctx, person) {
  if (isAdmin(ctx)) return !person.roles.includes('manager');
  return (
    (hasRole(ctx, 'rp') && side(person) === 'integrator' && !person.roles.includes('admin')) ||
    (hasRole(ctx, 'dev') && person.roles.includes('manager'))
  );
}

export function canManage(ctx, person) {
  return (
    isAdmin(ctx) ||
    (hasRole(ctx, 'rp') &&
      side(person) === 'integrator' &&
      !person.roles.some((role) => ['rp', 'admin'].includes(role))) ||
    (hasRole(ctx, 'dev') && person.roles.includes('manager'))
  );
}

export function manageableRoles(ctx) {
  if (isAdmin(ctx)) return ['rp', 'engineer', 'tech', 'dev'];
  if (hasRole(ctx, 'rp')) return ['rp', 'engineer', 'tech'];
  if (hasRole(ctx, 'dev')) return ['manager'];
  return [];
}

export function canSeePool(ctx, person) {
  if (isAdmin(ctx)) return true;
  if (ownsRole(ctx, 'rp')) return side(person) === 'integrator' && !person.roles.includes('admin');
  return ownsRole(ctx, 'dev') && person.roles.includes('manager');
}

export function canReadAccount(ctx, person) {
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

export function teamCanEdit(ctx, person, initial) {
  if (!person.active || !canSeePool(ctx, person)) return false;
  if (initial) return canManage(ctx, person);
  return canAdd(ctx, person) && !person.roles.includes('admin');
}

// Разделы выбранного объекта в порядке меню (render, L170). Нет объектов – пустое меню.
export function sections(ctx) {
  if (!availableObjects(ctx).length) return [];
  const object = ctx.state.objects.find((o) => o.id === ctx.objectId);
  const ids =
    object?.type === 'hotel'
      ? ['hotel', ...(canReadUsers(ctx) ? ['users'] : []), 'info']
      : [
          'apartments',
          ...(canViewTemplates(ctx) ? ['templates'] : []),
          ...(hasRole(ctx, 'rp') || hasRole(ctx, 'dev') ? ['shipments'] : []),
          ...(['admin', 'rp', 'engineer', 'dev'].some((role) => ownsRole(ctx, role))
            ? ['works']
            : []),
          ...(canReadUsers(ctx) ? ['users'] : []),
          'info',
        ];
  return ids.map((id) => ({ id, label: SECTION_LABELS[id] }));
}

// Выбор объекта при смене демо-входа: сохранить текущий, если доступен, иначе первый (switchActor).
export function resolveObjectId(ctx, preferred) {
  const list = availableObjects(ctx);
  return list.some((o) => o.id === preferred) ? preferred : list[0]?.id || '';
}

// Какой экран показать вместо запрошенной страницы (render, L170).
export function screenFor(ctx, page) {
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

export const initials = (name) =>
  name
    .split(' ')
    .map((part) => part[0])
    .slice(0, 2)
    .join('');

export const roleLabels = (roles) => roles.map((role) => ROLE_LABELS[role]);

// Подпись демо-входа: «ФИО · Роль + Роль»; в списке только активные аккаунты.
export const demoActors = (state) =>
  state.people
    .filter((person) => person.active)
    .map((person) => ({
      id: person.id,
      label: `${person.name} · ${roleLabels(person.roles).join(' + ')}`,
    }));
