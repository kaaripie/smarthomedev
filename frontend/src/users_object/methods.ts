// Эмулятор API ЛК для UC-01 в форме существующего applicationApi:
// createUsersObjectMethods({ read, save, ApiError }) подмешивается в createDemoApi, как
// createTemplateMethods. Работает на общем состоянии эмулятора (state.objects, state.people,
// state.rows, state.revision). Все права и разрешённые действия считаются здесь (сервер), UI их
// только отображает. Go-сервер обязан повторить те же правила (rules.ts, access-matrix.ts).
import type {
  ApiErrorClass,
  ApiErrorInstance,
  CabinetObject,
  CabinetState,
  Person,
  Role,
} from '../types/domain.ts';
import type { AccessContext } from './rules.ts';
import { statusAfterCommand } from '../api/kit-lifecycle.ts';
import { organizationContact, setOrganizationContact } from '../resident/organization-contact.ts';
import { recordOwner } from '../api/assembly-owner.ts';
import { ACCESS_KEYS, ROLE_LABELS, levelName } from './access-matrix.ts';
import { usersObjectObjects, usersObjectPeople, DEMO_INTEGRATOR } from './fixtures/seed.ts';
import {
  GLOBAL_PAGES,
  availableObjects,
  canManage,
  canReadAccount,
  canSee,
  canUseRegistry,
  canWrite,
  context,
  hasObjectAccess,
  initials,
  level,
  manageableRoles,
  roleLabels,
  screenFor,
  sections,
  side,
  texts,
} from './rules.ts';
import { messages, validEmail, validPhone } from './texts.ts';
import { createTeamMethods } from './team-methods.ts';
import { teamUi } from './team-texts.ts';
import {
  OBJECT_ARCHIVED,
  OBJECT_NOT_ARCHIVED,
  activeWorkBlocker,
  OBJECT_HAS_SHIPPED,
  OBJECT_NOTHING_SHIPPED,
  objectLifecycle,
  objectLifecycleTexts,
  removeObject,
} from './object-lifecycle.ts';

const clone = <T>(value: T): T => structuredClone(value);
const REGISTRY_ROLES: Role[] = ['admin', 'rp', 'engineer', 'tech'];

/** Тело запроса области: поля читаются и проверяются каждой операцией. */
export type UsersInput = Record<string, unknown>;

/** Контекст после scope: аккаунт сессии найден. */
export type UsersCtx = AccessContext & { me: Person };

export type UsersFail = (
  code: string,
  message: string,
  details?: unknown,
) => ApiErrorInstance & { details?: unknown };
export type UsersQuery = <R extends object>(
  input: UsersInput,
  run: (ctx: UsersCtx, state: CabinetState) => R,
) => R & { revision: number };
export type UsersCommand = <T, R extends object>(
  input: UsersInput,
  authorize: (ctx: UsersCtx) => T,
  apply: (ctx: UsersCtx, target: T, state: CabinetState) => R,
) => R & { revision: number };
export type UsersAudit = (state: CabinetState, ctx: AccessContext, textLine: string) => void;
export type UsersMarkPending = (
  state: CabinetState,
  personId: string,
  objectIds: string[],
  actorId: string,
) => string[];
// Операции, реализованные в этом срезе. Действия, которых нет в списке, сервер не выдаёт.
const IMPLEMENTED = new Set(['viewAccountRoles', 'revokeObjectAccess']);

// Состояние области внутри общего состояния эмулятора; недостающее заполняется синтетикой.
export function ensureUsersObjectState(state: CabinetState) {
  // Синтетика – только если поля нет вовсе; пустой массив – реально пустое состояние.
  if (state.objects === undefined) state.objects = usersObjectObjects();
  if (state.people === undefined) state.people = usersObjectPeople();
  if (!Array.isArray(state.objects) || !Array.isArray(state.people))
    throw new TypeError('Некорректная схема демоданных');
  for (const o of state.objects) o.integrator ||= DEMO_INTEGRATOR;
  if (!Number.isSafeInteger(state.objectCounter)) state.objectCounter = 100;
  state.audit ||= [];
  return state;
}

const ROLE_PRIORITY: Role[] = ['admin', 'rp', 'engineer', 'tech', 'dev', 'manager'];
export const primaryRoleOf = (account: Person | null | undefined) =>
  ROLE_PRIORITY.find((role) => account?.roles.includes(role)) || null;

export const registryRoleOf = (account: Person | null | undefined) =>
  account?.active ? REGISTRY_ROLES.find((role) => account.roles.includes(role)) || null : null;

// archived – только у объекта в архиве (Р-04), у действующего поля нет.
const objectView = (o: CabinetObject) => ({
  id: o.id,
  name: o.name,
  type: o.type,
  ...(o.archived === true ? { archived: true } : {}),
});
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

// Фиктивная запись эмулятора; боевой сервер отдаёт реальные метаданные без токенов.
const DEMO_INTEGRATION = Object.freeze({
  title: 'Рабочая среда Салют',
  status: 'Учебный контур, подключения к реальным устройствам нет.',
  serviceHome: 'DEMO-SERVICE-HOME',
});

export function createUsersObjectMethods({
  read,
  save,
  ApiError,
}: {
  read: () => CabinetState;
  save: (state: CabinetState) => void;
  ApiError: ApiErrorClass;
}) {
  const fail: UsersFail = (code, message, details) =>
    Object.assign(new ApiError(code, message), details ? { details } : {});
  // Отказ 409 с предметной причиной (reason) для HTTP-стенда и Go-сервера.
  const refuse = (code: string, message: string, reason: string, details?: unknown) =>
    Object.assign(fail(code, message, details), { reason });

  function scope(state: CabinetState, input: UsersInput = {}): UsersCtx {
    ensureUsersObjectState(state);
    const actorId = (input.actorId || input.role) as string;
    const ctx = context(state, actorId, typeof input.objectId === 'string' ? input.objectId : '');
    if (!ctx.me) throw fail('AUTH_REQUIRED', 'Требуется вход в систему');
    return ctx as UsersCtx;
  }

  // Общие проверки доступа к объекту для операций области «Пользователи / Об объекте».
  function objectScope(ctx: UsersCtx) {
    if (!ctx.me.active) throw fail('FORBIDDEN', texts.inactiveTitle);
    if (!hasObjectAccess(ctx)) throw fail('FORBIDDEN', 'Нет доступа к объекту');
    // hasObjectAccess подтверждает объект из справочника.
    return ctx.state.objects.find((o) => o.id === ctx.objectId)!;
  }

  const query: UsersQuery = (input, run) => {
    const state = read();
    const result = run(scope(state, input), state);
    return clone({ ...result, revision: state.revision });
  };

  // Права проверяются раньше ревизии: без права не сообщаем о состоянии данных.
  const command: UsersCommand = (input, authorize, apply) => {
    const state = read();
    const ctx = scope(state, input);
    const target = authorize(ctx);
    if (!Number.isSafeInteger(input?.expectedRevision) || input.expectedRevision !== state.revision)
      throw fail('CONFLICT', messages.revisionConflict);
    const result = apply(ctx, target, state);
    state.revision += 1;
    save(state);
    return clone({ ...result, revision: state.revision });
  };

  // Команда без общей ревизии: конкурентность проверяет authorize по отпечаткам записей
  // (teamSignature прототипа). Всё проверяется до первой записи – частичного применения нет.
  const mutate: UsersCommand = (input, authorize, apply) => {
    const state = read();
    const ctx = scope(state, input);
    const target = authorize(ctx);
    const result = apply(ctx, target, state);
    state.revision += 1;
    save(state);
    return clone({ ...result, revision: state.revision });
  };

  const audit: UsersAudit = (state, ctx, textLine) => {
    // ensureUsersObjectState создаёт журнал.
    state.audit!.unshift({
      who: ctx.me?.name || 'Платформа',
      at: new Date().toISOString(),
      text: textLine,
    });
  };

  const account = (me: Person) => ({
    id: me.id,
    displayName: me.name,
    email: me.email,
    initials: initials(me.name),
    roles: [...me.roles],
    roleLabels: roleLabels(me.roles),
    side: side(me),
    active: Boolean(me.active),
  });

  // Явный objectId никогда не подменяется: недоступный объект – пустые разделы и запрет.
  // defaultObjectId – подсказка оболочке (первый доступный), данные по нему не отдаются.
  function workspace(ctx: UsersCtx, page: string) {
    const list = availableObjects(ctx);
    const allowed = hasObjectAccess(ctx);
    const object = allowed ? list.find((o) => o.id === ctx.objectId) : null;
    return {
      account: account(ctx.me),
      role: primaryRoleOf(ctx.me),
      registryRole: registryRoleOf(ctx.me),
      objects: list.map(objectView),
      objectId: ctx.objectId,
      selectedObjectId: object ? object.id : null,
      defaultObjectId: list[0]?.id || null,
      objectPlaceholder: list.length ? null : texts.noObjectsOption,
      canCreateObject: Boolean(ctx.me.active && ctx.me.roles.includes('admin')),
      sections: allowed ? sections(ctx) : [],
      capabilities: Object.fromEntries(ACCESS_KEYS.map((key) => [key, levelName(level(ctx, key))])),
      screen: screenFor(ctx, page),
      crumb: GLOBAL_PAGES.includes(page) ? texts.profileCrumb : object?.name || 'Объекты',
      // Меню профиля прототипа: «Мой профиль», «Все сотрудники» (canUseRegistry).
      profileMenu: [
        { id: 'profile', label: 'Мой профиль' },
        ...(canUseRegistry(ctx) ? [{ id: 'allpeople', label: teamUi.allPeople }] : []),
      ],
    };
  }

  // Отзыв доступа и изменение назначений записываются одной ревизией.
  const markPending: UsersMarkPending = (state, personId, objectIds, actorId) => {
    const changed: string[] = [];
    for (const row of state.rows || []) {
      if (row.worker !== personId || !objectIds.includes(row.obj)) continue;
      const status = statusAfterCommand(row, state.services);
      const early = status === 'K1' || status === 'K2';
      if (!early && !['K3', 'K4', 'K4d', 'K6', 'K7', 'K8', 'K11', 'K12', 'K13'].includes(status))
        continue;
      if (early) row.worker = null;
      else {
        row.needsReassignment = true;
        if (row.started) {
          if (!row.paused) row.pauseStartedAt = new Date().toISOString();
          row.paused = true;
          row.pauseReason = 'Прочее';
        }
        changed.push(row.id);
      }
      recordOwner(
        row,
        {
          action: early ? 'release' : 'needs-reassignment',
          reason: 'access-revoked',
          actorId,
          workerId: early ? null : personId,
          previousWorkerId: personId,
          revision: state.revision + 1,
          at: new Date().toISOString(),
        },
        ApiError,
      );
    }
    return changed;
  };

  const team = createTeamMethods({ fail, query, command, mutate, audit, markPending });

  return {
    ...team,
    async listDemoAccounts() {
      const state = ensureUsersObjectState(read());
      return clone({
        revision: state.revision,
        items: state.people
          .filter((p) => p.active)
          .map((p) => ({
            actorId: p.id,
            label: `${p.name} · ${roleLabels(p.roles).join(' + ')}`,
            role: primaryRoleOf(p),
            registryRole: registryRoleOf(p),
          })),
      });
    },

    async getWorkspace(input: UsersInput = {}) {
      return query(input, (ctx) =>
        workspace(ctx, typeof input.page === 'string' ? input.page : ''),
      );
    },

    async listObjectTeam(input: UsersInput = {}) {
      return query(input, (ctx) => {
        const object = objectScope(ctx);
        if (level(ctx, 'object_users') < 1) throw fail('FORBIDDEN', texts.usersForbiddenHint);
        const edit = canWrite(ctx, 'object_users');
        const team = ctx.state.people.filter(
          (p) => p.active && p.objects.includes(ctx.objectId) && canSee(ctx, p),
        );
        const q = text(input.q).toLocaleLowerCase('ru-RU');
        const role = typeof input.filterRole === 'string' ? input.filterRole : '';
        const admin = ctx.me.roles.includes('admin');
        return {
          objectId: object.id,
          objectName: object.name,
          summary: `${object.name} · Пользователей в объекте: ${team.length}`,
          // Кнопки заголовка прототипа: при праве записи – «Состав команды» и «Все сотрудники».
          actions: edit && canUseRegistry(ctx) ? ['openTeamEditor', 'openAllPeople'] : [],
          manageableRoles: manageableRoles(ctx),
          roleFilterOptions: [
            { id: '', label: 'Все роли' },
            ...Object.entries(ROLE_LABELS)
              .filter(([id]) => id !== 'admin' || admin)
              .map(([id, label]) => ({ id, label })),
          ],
          items: team
            .filter(
              (p) =>
                (!role || p.roles.includes(role as Role)) &&
                (!q || `${p.name} ${p.email}`.toLocaleLowerCase('ru-RU').includes(q)),
            )
            .map((p) => ({
              id: p.id,
              name: p.name,
              email: p.email,
              roleLabels: roleLabels(p.roles),
              actions: [
                ...(canReadAccount(ctx, p) ? ['viewAccountRoles'] : []),
                ...(edit && p.id !== ctx.me.id && canManage(ctx, p) ? ['revokeObjectAccess'] : []),
              ].filter((action) => IMPLEMENTED.has(action)),
            })),
        };
      });
    },

    async getAccountRoles(input: UsersInput = {}) {
      return query(input, (ctx) => {
        const person = ctx.state.people.find((p) => p.id === input.personId);
        if (!person || !canReadAccount(ctx, person)) throw fail('FORBIDDEN', 'Нет доступа');
        const admin = ctx.me.roles.includes('admin');
        const visible = availableObjects(ctx).map((o) => o.id);
        const ids = admin ? person.objects : person.objects.filter((id) => visible.includes(id));
        return {
          person: {
            id: person.id,
            name: person.name,
            email: person.email,
            roleLabels: roleLabels(person.roles),
          },
          objects: ids.map((id) => ctx.state.objects.find((o) => o.id === id)?.name || id),
        };
      });
    },

    async revokeObjectAccess(input: UsersInput = {}) {
      return command(
        input,
        (ctx) => {
          objectScope(ctx);
          const person = ctx.state.people.find((p) => p.id === input.personId);
          if (
            !person ||
            person.id === ctx.me.id ||
            !canWrite(ctx, 'object_users') ||
            !canManage(ctx, person) ||
            !person.objects.includes(ctx.objectId)
          )
            throw fail('FORBIDDEN', 'Нет права на операцию');
          return person;
        },
        (ctx, person, state) => {
          const pendingApartmentIds = markPending(state, person.id, [ctx.objectId], ctx.me.id);
          person.objects = person.objects.filter((id) => id !== ctx.objectId);
          audit(state, ctx, `Отозван доступ ${person.email}`);
          return { changedIds: [person.id], pendingApartmentIds };
        },
      );
    },

    async getObjectInfo(input: UsersInput = {}) {
      return query(input, (ctx) => {
        const object = objectScope(ctx);
        return {
          object: {
            id: object.id,
            name: object.name,
            type: object.type,
            address: object.address || '',
            customer: object.customer || '',
            integrator: object.integrator || DEMO_INTEGRATOR,
          },
          editable: ctx.me.roles.includes('admin') && object.archived !== true,
          // Р-04: удаление или архив – действие выбирает сервер по отгруженным квартирам.
          lifecycle: objectLifecycle(ctx.state, object, {
            admin: Boolean(ctx.me.active && ctx.me.roles.includes('admin')),
          }),
          ...(ctx.me.roles.includes('dev') && object.type === 'apt'
            ? {
                residentContact: organizationContact(ctx.state, object) || {
                  phone: '',
                  email: '',
                  hours: '',
                },
              }
            : {}),
        };
      });
    },

    async updateObjectInfo(input: UsersInput = {}) {
      return command(
        input,
        (ctx) => {
          const object = objectScope(ctx);
          if (!ctx.me.roles.includes('admin')) throw fail('FORBIDDEN', 'Нет права на операцию');
          return object;
        },
        (ctx, object, state) => {
          if (object.archived === true)
            throw refuse('BLOCKED', objectLifecycleTexts.archived, OBJECT_ARCHIVED);
          const fields = objectFields(input);
          if (
            state.objects.some(
              (o) => o.id !== object.id && o.name.toLowerCase() === fields.name.toLowerCase(),
            )
          )
            throw fail('CONFLICT', messages.objectDuplicate);
          Object.assign(object, fields);
          audit(state, ctx, `Изменены данные объекта ${object.name}`);
          return { object: objectView(object) };
        },
      );
    },

    async updateOrganizationContact(input: UsersInput = {}) {
      return command(
        input,
        (ctx) => {
          const object = objectScope(ctx);
          if (!ctx.me.active || !ctx.me.roles.includes('dev') || object.type !== 'apt')
            throw fail('FORBIDDEN', 'Нет права на операцию');
          return object;
        },
        (ctx, object, state) => {
          const c = {
            phone: text(input.phone),
            email: text(input.email),
            hours: text(input.hours),
          };
          if (c.phone.length > 30 || (c.phone && !validPhone(c.phone)))
            throw fail('VALIDATION', messages.phoneInvalid);
          if (c.email.length > 120 || (c.email && !validEmail(c.email)))
            throw fail('VALIDATION', messages.emailInvalid);
          if (c.hours.length > 80) throw fail('VALIDATION', 'Слишком длинное описание часов связи');
          if (!c.phone && !c.email) throw fail('VALIDATION', messages.contactRequired);
          setOrganizationContact(state, object, c);
          audit(state, ctx, 'Обновлены контакты организации для жителей');
          return { residentContact: c };
        },
      );
    },

    // Р-04: объект без отгруженных квартир удаляется вместе с квартирами и шаблонами.
    async deleteObject(input: UsersInput = {}) {
      return command(
        input,
        (ctx) => {
          const object = objectScope(ctx);
          if (!ctx.me.roles.includes('admin')) throw fail('FORBIDDEN', 'Нет права на операцию');
          return object;
        },
        (ctx, object, state) => {
          const { shipped } = objectLifecycle(state, object, { admin: true });
          if (shipped)
            throw refuse('BLOCKED', objectLifecycleTexts.hasShipped(shipped), OBJECT_HAS_SHIPPED, {
              shipped,
            });
          // Р-128: без отгрузок, но с активной наладкой или работами – удалять нельзя.
          const active = activeWorkBlocker(state, object.id);
          if (active)
            throw refuse('CONFLICT', active.message, active.reason, {
              apartments: active.apartments,
            });
          const removed = removeObject(state, object.id);
          audit(state, ctx, objectLifecycleTexts.auditDeleted(object.name, removed.apartments));
          return {
            objectId: object.id,
            deleted: true,
            apartments: removed.apartments,
            message: objectLifecycleTexts.deleted(object.name),
          };
        },
      );
    },

    // Р-04: объект с отгруженными квартирами – только архив.
    async archiveObject(input: UsersInput = {}) {
      return command(
        input,
        (ctx) => {
          const object = objectScope(ctx);
          if (!ctx.me.roles.includes('admin')) throw fail('FORBIDDEN', 'Нет права на операцию');
          return object;
        },
        (ctx, object, state) => {
          if (object.archived === true)
            throw refuse('BLOCKED', objectLifecycleTexts.archived, OBJECT_ARCHIVED);
          const { shipped } = objectLifecycle(state, object, { admin: true });
          if (!shipped)
            throw refuse('BLOCKED', objectLifecycleTexts.nothingShipped, OBJECT_NOTHING_SHIPPED);
          object.archived = true;
          object.archivedAt = new Date().toISOString();
          audit(state, ctx, objectLifecycleTexts.auditArchived(object.name, shipped));
          return {
            object: objectView(object),
            message: objectLifecycleTexts.archivedDone(object.name),
          };
        },
      );
    },

    // Р-128: «Вернуть из архива» – только администратор; объект снова редактируется.
    async restoreObject(input: UsersInput = {}) {
      return command(
        input,
        (ctx) => {
          const object = objectScope(ctx);
          if (!ctx.me.roles.includes('admin')) throw fail('FORBIDDEN', 'Нет права на операцию');
          return object;
        },
        (ctx, object, state) => {
          if (object.archived !== true)
            throw refuse('BLOCKED', objectLifecycleTexts.notArchived, OBJECT_NOT_ARCHIVED);
          delete object.archived;
          delete object.archivedAt;
          audit(state, ctx, objectLifecycleTexts.auditRestored(object.name));
          return {
            object: objectView(object),
            message: objectLifecycleTexts.restored(object.name),
          };
        },
      );
    },

    async reserveObjectId(input: UsersInput = {}) {
      return command(
        input,
        (ctx) => {
          if (!ctx.me.active || !ctx.me.roles.includes('admin'))
            throw fail('FORBIDDEN', 'Нет права на операцию');
        },
        (ctx, _, state) => {
          state.objectCounter! += 1;
          return { objectId: `o${state.objectCounter}`, integrator: DEMO_INTEGRATOR };
        },
      );
    },

    async createObject(input: UsersInput = {}) {
      return command(
        input,
        (ctx) => {
          if (!ctx.me.active || !ctx.me.roles.includes('admin'))
            throw fail('FORBIDDEN', 'Нет права на операцию');
        },
        (ctx, _, state) => {
          const fields = objectFields(input);
          const type = input.type === 'hotel' ? 'hotel' : 'apt';
          if (state.objects.some((o) => o.name.toLowerCase() === fields.name.toLowerCase()))
            throw fail('CONFLICT', messages.objectDuplicate);
          const id = text(input.objectId);
          if (!/^o\d+$/.test(id) || state.objects.some((o) => o.id === id))
            throw fail('CONFLICT', messages.objectIdTaken);
          const object = { id, ...fields, integrator: DEMO_INTEGRATOR, type };
          state.objects.push(object);
          audit(state, ctx, `Создан объект ${object.name}`);
          return { object: objectView(object), page: type === 'hotel' ? 'hotel' : 'apartments' };
        },
      );
    },

    async getProfile(input: UsersInput = {}) {
      return query(input, (ctx) => {
        if (!ctx.me.active) throw fail('FORBIDDEN', texts.inactiveTitle);
        const manager = ctx.me.roles.includes('manager');
        return {
          account: account(ctx.me),
          actions: canUseRegistry(ctx) ? ['openAllPeople'] : [],
          clientContact: manager ? contactOf(ctx.me) : null,
          // Метаданные интеграции приходят от сервера; в демо – фиктивная запись эмулятора.
          integration: { ...DEMO_INTEGRATION },
        };
      });
    },

    async updateClientContact(input: UsersInput = {}) {
      return command(
        input,
        (ctx) => {
          if (!ctx.me.active || !ctx.me.roles.includes('manager'))
            throw fail('FORBIDDEN', 'Нет права на операцию');
          return ctx.me;
        },
        (ctx, me, state) => {
          const c = {
            name: text(input.name).slice(0, 80),
            phone: text(input.phone).slice(0, 30),
            email: text(input.email).slice(0, 120),
            hours: text(input.hours).slice(0, 80),
          };
          if (c.phone && !validPhone(c.phone)) throw fail('VALIDATION', messages.phoneInvalid);
          if (c.email && !validEmail(c.email)) throw fail('VALIDATION', messages.emailInvalid);
          if (!c.phone && !c.email) throw fail('VALIDATION', messages.contactRequired);
          me.clientContact = c;
          audit(state, ctx, `Обновлены контакты для жителей: ${me.name}`);
          return { clientContact: contactOf(me) };
        },
      );
    },
  };

  function objectFields(input: UsersInput) {
    const fields = {
      name: text(input.name),
      address: text(input.address),
      customer: text(input.customer),
    };
    if (!fields.name || !fields.address || !fields.customer)
      throw fail('VALIDATION', messages.objectRequired);
    if (fields.name.length > 160 || fields.address.length > 300 || fields.customer.length > 200)
      throw fail('VALIDATION', messages.objectTooLong);
    return fields;
  }
}

export function contactOf(person: Person) {
  const c = person.clientContact || {};
  return {
    name: String(c.name || '').trim(),
    phone: String(c.phone || '').trim(),
    email: String(c.email || '').trim(),
    hours: String(c.hours || '').trim(),
  };
}
