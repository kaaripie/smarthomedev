// Эмулятор API ЛК: «Все сотрудники» (реестр) и «Состав команды» объекта.
// Поведение – последние определения proto.js v8.12: allpeople, visibleRoster, poolPeople,
// employeeObjects, openEmployeeForm/commitEmployeeForm, editUser/saveUser, deactivate,
// restoreUser, rosterAssignObjects/commitRosterObjects, openTeamEditor/teamRows/teamCanEdit,
// reviewTeamChanges/commitTeamChanges. Права считает сервер; UI получает готовые actions.
// Подключается из createUsersObjectMethods; общие помощники (query/command/audit/markPending)
// передаются оттуда, чтобы ревизия, аудит и ошибки были едиными для всей области.
import { ROLE_LABELS } from './access-matrix.mjs';
import {
  availableObjects,
  canAdd,
  canReadAccount,
  canSeePool,
  canUseRegistry,
  canWrite,
  hasObjectAccess,
  manageableRoles,
  roleLabels,
  teamCanEdit,
  texts,
} from './rules.mjs';
import { teamMessages, teamUi } from './team-texts.mjs';

const INTEGRATOR_ROLES = ['rp', 'engineer', 'tech'];
const DEVELOPER_ROLES = ['dev', 'manager'];
const text = (value) => (typeof value === 'string' ? value.trim() : '');
const list = (value) =>
  Array.isArray(value) ? [...new Set(value.filter((v) => typeof v === 'string'))] : [];

// teamSignature прототипа: активность, роли и участие в объекте.
export const teamSignature = (person, objectId) =>
  JSON.stringify([person.active, person.roles, person.objects.includes(objectId)]);
// Отпечаток карточки для формы редактирования (employeeForm.stamp).
export const employeeStamp = (person) => JSON.stringify([person.name, person.email, person.roles]);

// employeeNameFields: хранимые поля либо разбор ФИО «Имя Отчество Фамилия».
export function employeeNameFields(person) {
  if (person?.surname !== undefined)
    return { surname: person.surname, givenName: person.givenName || '' };
  const parts = (person?.name || '').trim().split(/\s+/).filter(Boolean);
  return parts.length > 1
    ? { surname: parts.at(-1), givenName: parts.slice(0, -1).join(' ') }
    : { surname: '', givenName: parts[0] || '' };
}

const mixedSides = (roles) =>
  roles.some((r) => DEVELOPER_ROLES.includes(r)) && roles.some((r) => INTEGRATOR_ROLES.includes(r));

export function createTeamMethods({ fail, query, command, mutate, audit, markPending }) {
  const isAdmin = (ctx) => ctx.me.roles.includes('admin');
  const denied = () => fail('FORBIDDEN', 'Нет права на операцию');

  // canUseRegistry: активный Администратор либо РП/РП застройщика с доступом к объекту.
  function registryScope(ctx) {
    if (!ctx.me.active) throw fail('FORBIDDEN', texts.inactiveTitle);
    if (!canUseRegistry(ctx)) throw fail('FORBIDDEN', texts.registryForbiddenHint);
  }
  const pool = (ctx) => ctx.state.people.filter((p) => canSeePool(ctx, p));
  const person = (ctx, id) => ctx.state.people.find((p) => p.id === id) || null;
  const objectName = (ctx, id) => ctx.state.objects.find((o) => o.id === id)?.name || id;
  const matches = (p, q, role) =>
    (!role || p.roles.includes(role)) &&
    (!q || `${p.name} ${p.email}`.toLocaleLowerCase('ru-RU').includes(q));
  const roleFilterOptions = (ctx) => [
    { id: '', label: 'Все роли' },
    ...Object.entries(ROLE_LABELS)
      .filter(([id]) => id !== 'admin' || isAdmin(ctx))
      .map(([id, label]) => ({ id, label })),
  ];
  const selectable = (ctx, p) => p.active && canAdd(ctx, p) && !p.roles.includes('admin');
  const managedByAdmin = (ctx, p) => isAdmin(ctx) && !p.roles.includes('admin');

  function employeeRow(ctx, p) {
    const visible = availableObjects(ctx).map((o) => o.id);
    const ids = p.objects.filter((id) => isAdmin(ctx) || visible.includes(id));
    const actions = managedByAdmin(ctx, p)
      ? ['editEmployee', 'editEmployeeAccess', p.active ? 'deactivateEmployee' : 'restoreEmployee']
      : canReadAccount(ctx, p)
        ? ['viewAccountRoles']
        : [];
    return {
      id: p.id,
      name: p.name,
      email: p.email,
      roleLabels: roleLabels(p.roles),
      allObjects: p.roles.includes('admin'),
      objects: p.roles.includes('admin') ? [] : ids.map((id) => objectName(ctx, id)),
      active: Boolean(p.active),
      selectable: selectable(ctx, p),
      actions,
    };
  }

  // Роли формы: разрешённые актору и уже имеющиеся у сотрудника (rolePickerHTML / editUser).
  function roleOptions(ctx, current, { includeAdmin = false } = {}) {
    const allowed = manageableRoles(ctx);
    const ids = [...new Set([...allowed, ...current])].filter((r) => includeAdmin || r !== 'admin');
    return ids.map((id) => ({
      id,
      label: ROLE_LABELS[id],
      checked: current.includes(id),
      enabled: allowed.includes(id),
    }));
  }

  // Проверки commitEmployeeForm; возвращает нормализованные поля.
  function employeeFields(ctx, input, target) {
    const givenName = text(input.givenName).slice(0, 160);
    const surname = text(input.surname).slice(0, 120);
    const email = text(input.email).toLowerCase().slice(0, 254);
    const roles = list(input.accountRoles);
    if (!givenName || !surname || !/^\S+@\S+\.\S+$/.test(email) || !roles.length)
      throw fail('VALIDATION', teamMessages.employeeRequired);
    if (roles.some((r) => !manageableRoles(ctx).includes(r) && !target?.roles.includes(r)))
      throw fail('VALIDATION', teamMessages.roleUnavailable);
    if (mixedSides(roles)) throw fail('VALIDATION', teamMessages.mixedSides);
    const duplicate = ctx.state.people.find(
      (p) => p.id !== target?.id && p.email.toLowerCase() === email,
    );
    if (duplicate) {
      if (!canSeePool(ctx, duplicate)) throw fail('CONFLICT', teamMessages.emailTakenHidden);
      throw fail('CONFLICT', teamUi.duplicateTitle, {
        reason: 'employeeExists',
        name: duplicate.name,
        email: duplicate.email,
        active: Boolean(duplicate.active),
        hint: duplicate.active ? teamUi.duplicateActive : teamUi.duplicateInactive,
      });
    }
    return { givenName, surname, email, roles };
  }

  function teamScope(ctx) {
    registryScope(ctx);
    if (!hasObjectAccess(ctx) || !canWrite(ctx, 'object_users')) throw denied();
    return ctx.state.objects.find((o) => o.id === ctx.objectId);
  }

  // Изменения состава: [{ personId, include, signature }]. Любое расхождение – весь запрос отклонён.
  function teamDelta(ctx, input) {
    const raw = Array.isArray(input.changes) ? input.changes : [];
    const seen = new Set();
    const delta = [];
    for (const item of raw) {
      const id = typeof item?.personId === 'string' ? item.personId : '';
      if (!id || seen.has(id) || typeof item.include !== 'boolean')
        throw fail('VALIDATION', 'Некорректная команда');
      seen.add(id);
      delta.push({ id, include: item.include, signature: item.signature });
    }
    if (!delta.length) throw fail('VALIDATION', teamMessages.noChanges);
    const conflict = delta.some(({ id, include, signature }) => {
      const p = person(ctx, id);
      if (!p || teamSignature(p, ctx.objectId) !== signature) return true;
      const initial = p.objects.includes(ctx.objectId);
      return initial === include || !teamCanEdit(ctx, p, initial);
    });
    if (conflict)
      throw fail('CONFLICT', teamMessages.teamChanged, {
        reason: 'teamChanged',
        title: teamUi.teamChangedTitle,
      });
    return delta.map((d) => ({ ...d, person: person(ctx, d.id) }));
  }

  function activeWork(ctx, removing) {
    const serviceActive = (row) =>
      (ctx.state.services || []).some((s) => s.apt === row.id && s.status === 'Работы начаты');
    return (ctx.state.rows || [])
      .filter(
        (row) =>
          row.obj === ctx.objectId &&
          removing.includes(row.worker) &&
          row.started &&
          (!row.sealed || serviceActive(row)),
      )
      .map((row) => ({
        apartmentId: row.id,
        number: String(row.number),
        worker: person(ctx, row.worker)?.name || 'Не назначен',
      }));
  }

  return {
    async listEmployees(input = {}) {
      return query(input, (ctx) => {
        registryScope(ctx);
        const q = text(input.q).toLocaleLowerCase('ru-RU');
        const role = typeof input.filterRole === 'string' ? input.filterRole : '';
        const state = ['active', 'inactive', 'all'].includes(input.state) ? input.state : 'active';
        const employees = pool(ctx);
        return {
          title: teamUi.allPeopleTitle,
          subtitle: `Всего сотрудников: ${employees.length}`,
          actions: ['createEmployee'],
          roleFilterOptions: roleFilterOptions(ctx),
          stateOptions: teamUi.stateOptions,
          objectOptions: availableObjects(ctx).map((o) => ({ id: o.id, name: o.name })),
          items: employees
            .filter(
              (p) =>
                matches(p, q, role) &&
                (state === 'all' || (state === 'inactive' ? !p.active : p.active)),
            )
            .map((p) => employeeRow(ctx, p)),
        };
      });
    },

    async getEmployeeForm(input = {}) {
      return query(input, (ctx) => {
        registryScope(ctx);
        const target = input.personId ? person(ctx, input.personId) : null;
        if (input.personId && (!target || !managedByAdmin(ctx, target))) throw denied();
        const fields = employeeNameFields(target);
        return {
          mode: target ? 'edit' : 'create',
          title: target ? teamUi.editEmployeeTitle : teamUi.createEmployeeTitle,
          submitLabel: target ? teamUi.save : teamUi.createEmployee,
          personId: target?.id || null,
          stamp: target ? employeeStamp(target) : null,
          givenName: fields.givenName,
          surname: fields.surname,
          email: target?.email || '',
          roleOptions: roleOptions(ctx, target?.roles || []),
        };
      });
    },

    async createEmployee(input = {}) {
      return command(
        input,
        (ctx) => registryScope(ctx),
        (ctx, _, state) => {
          const f = employeeFields(ctx, input, null);
          state.personCounter = Number.isSafeInteger(state.personCounter)
            ? state.personCounter + 1
            : 101;
          let id = `u${state.personCounter}`;
          while (state.people.some((p) => p.id === id)) id = `u${++state.personCounter}`;
          const created = {
            id,
            name: `${f.givenName} ${f.surname}`,
            givenName: f.givenName,
            surname: f.surname,
            email: f.email,
            roles: f.roles,
            objects: [],
            active: true,
            creator: ctx.me.id,
          };
          state.people.push(created);
          audit(state, ctx, `Создан сотрудник в реестре ${f.email}`);
          return {
            employee: employeeRow(ctx, created),
            signature: teamSignature(created, ctx.objectId),
          };
        },
      );
    },

    async updateEmployee(input = {}) {
      return command(
        input,
        (ctx) => {
          registryScope(ctx);
          const target = person(ctx, input.personId);
          if (!target || !managedByAdmin(ctx, target)) throw denied();
          if (employeeStamp(target) !== input.stamp)
            throw fail('CONFLICT', teamMessages.employeeChanged);
          return target;
        },
        (ctx, target, state) => {
          const f = employeeFields(ctx, input, target);
          const pendingApartmentIds =
            target.roles.includes('tech') && !f.roles.includes('tech')
              ? markPending(state, target.id, target.objects, ctx.me.id)
              : [];
          Object.assign(target, {
            name: `${f.givenName} ${f.surname}`,
            givenName: f.givenName,
            surname: f.surname,
            email: f.email,
            roles: f.roles,
          });
          audit(state, ctx, `Изменён сотрудник ${f.email}`);
          return { employee: employeeRow(ctx, target), pendingApartmentIds };
        },
      );
    },

    // editUser: роли и объектные доступы (только Администратор).
    async getEmployeeAccess(input = {}) {
      return query(input, (ctx) => {
        registryScope(ctx);
        const target = person(ctx, input.personId);
        if (!target || !isAdmin(ctx) || !canWrite(ctx, 'account_roles')) throw denied();
        const admin = target.roles.includes('admin');
        return {
          personId: target.id,
          title: `${teamUi.accessTitlePrefix}${target.name}`,
          email: target.email,
          isAdmin: admin,
          signature: teamSignature(target, '') + employeeStamp(target) + target.objects.join(','),
          roleOptions: admin
            ? []
            : roleOptions(ctx, target.roles).map((o) => ({
                ...o,
                hint: o.enabled ? '' : teamUi.roleByDeveloper,
              })),
          objectOptions: admin
            ? []
            : ctx.state.objects.map((o) => ({
                id: o.id,
                name: o.name,
                checked: target.objects.includes(o.id),
              })),
        };
      });
    },

    async updateEmployeeAccess(input = {}) {
      return command(
        input,
        (ctx) => {
          registryScope(ctx);
          const target = person(ctx, input.personId);
          if (!target || !isAdmin(ctx) || target.roles.includes('admin')) throw denied();
          const signature =
            teamSignature(target, '') + employeeStamp(target) + target.objects.join(',');
          if (signature !== input.signature) throw fail('CONFLICT', teamMessages.employeeChanged);
          return target;
        },
        (ctx, target, state) => {
          const roles = list(input.accountRoles);
          const objectIds = list(input.accessObjectIds);
          if (
            !roles.length ||
            mixedSides(roles) ||
            roles.some((r) => !target.roles.includes(r) && !manageableRoles(ctx).includes(r))
          )
            throw fail('VALIDATION', teamMessages.checkRoles);
          if (objectIds.some((id) => !state.objects.some((o) => o.id === id)))
            throw fail('VALIDATION', teamMessages.objectsUnavailable);
          const removed = target.objects.filter((id) => !objectIds.includes(id));
          if (target.roles.includes('tech') && !roles.includes('tech'))
            removed.push(...target.objects);
          const pendingApartmentIds = markPending(
            state,
            target.id,
            [...new Set(removed)],
            ctx.me.id,
          );
          target.roles = roles;
          target.objects = objectIds;
          audit(state, ctx, `Изменены права ${target.email}`);
          return { employee: employeeRow(ctx, target), pendingApartmentIds };
        },
      );
    },

    async deactivateEmployee(input = {}) {
      return command(
        input,
        (ctx) => {
          registryScope(ctx);
          const target = person(ctx, input.personId);
          if (!target || !managedByAdmin(ctx, target) || !target.active) throw denied();
          return target;
        },
        (ctx, target, state) => {
          const pendingApartmentIds = markPending(state, target.id, target.objects, ctx.me.id);
          target.active = false;
          target.objects = [];
          audit(state, ctx, `Деактивирован ${target.email}`);
          return { employee: employeeRow(ctx, target), pendingApartmentIds };
        },
      );
    },

    async restoreEmployee(input = {}) {
      return command(
        input,
        (ctx) => {
          registryScope(ctx);
          const target = person(ctx, input.personId);
          if (!target || !managedByAdmin(ctx, target) || target.active) throw denied();
          return target;
        },
        (ctx, target, state) => {
          const objectIds = list(input.accessObjectIds);
          if (objectIds.some((id) => !state.objects.some((o) => o.id === id)))
            throw fail('VALIDATION', teamMessages.objectsUnavailable);
          target.active = true;
          target.objects = objectIds;
          audit(state, ctx, `Восстановлен ${target.email}`);
          return { employee: employeeRow(ctx, target) };
        },
      );
    },

    // commitRosterObjects: добавить выбранных сотрудников в объекты (имеющиеся доступы сохраняются).
    async grantObjectAccess(input = {}) {
      return command(
        input,
        (ctx) => registryScope(ctx),
        (ctx, _, state) => {
          const objectIds = list(input.accessObjectIds);
          const visible = availableObjects(ctx).map((o) => o.id);
          if (!objectIds.length || objectIds.some((id) => !visible.includes(id)))
            throw fail('VALIDATION', teamMessages.chooseObjects);
          const ids = list(input.personIds);
          const people = ids.map((id) => person(ctx, id));
          if (!ids.length || people.some((p) => !p || !canSeePool(ctx, p) || !selectable(ctx, p)))
            throw fail('CONFLICT', teamMessages.rosterChanged);
          for (const p of people) p.objects = [...new Set([...p.objects, ...objectIds])];
          audit(
            state,
            ctx,
            `Выданы доступы сотрудникам ${people.map((p) => p.name).join(', ')} к объектам ${objectIds.join(', ')}`,
          );
          return { changedIds: ids };
        },
      );
    },

    // openTeamEditor: пул активных сотрудников стороны с исходным участием и отпечатком.
    async getTeamDraft(input = {}) {
      return query(input, (ctx) => {
        const object = teamScope(ctx);
        return {
          objectId: object.id,
          title: `${teamUi.teamTitlePrefix}${object.name}`,
          roleFilterOptions: roleFilterOptions(ctx),
          participationOptions: teamUi.participationOptions,
          canCreateEmployee: true,
          items: pool(ctx)
            .filter((p) => p.active)
            .map((p) => {
              const initial = p.objects.includes(ctx.objectId);
              return {
                id: p.id,
                name: p.name,
                email: p.email,
                roles: [...p.roles],
                roleLabels: roleLabels(p.roles),
                initial,
                editable: teamCanEdit(ctx, p, initial),
                signature: teamSignature(p, ctx.objectId),
              };
            }),
        };
      });
    },

    // reviewTeamChanges: точный список изменений и активные работы, без изменения данных.
    async previewTeamChanges(input = {}) {
      return query(input, (ctx) => {
        teamScope(ctx);
        const delta = teamDelta(ctx, input);
        const removing = delta.filter((d) => !d.include).map((d) => d.id);
        return {
          title: teamUi.confirmTitle,
          rows: delta.map((d) => ({
            personId: d.id,
            name: d.person.name,
            change: d.include ? teamUi.changeAdd : teamUi.changeRemove,
          })),
          activeWork: activeWork(ctx, removing),
        };
      });
    },

    // commitTeamChanges: всё или ничего. Отпечатки сверяются до первой записи.
    async applyTeamChanges(input = {}) {
      return mutate(
        input,
        (ctx) => {
          teamScope(ctx);
          return teamDelta(ctx, input);
        },
        (ctx, delta, state) => {
          const pendingApartmentIds = [];
          for (const { include, person: p } of delta) {
            if (include) p.objects = [...new Set([...p.objects, ctx.objectId])];
            else {
              pendingApartmentIds.push(...markPending(state, p.id, [ctx.objectId], ctx.me.id));
              p.objects = p.objects.filter((id) => id !== ctx.objectId);
            }
          }
          const object = state.objects.find((o) => o.id === ctx.objectId);
          audit(
            state,
            ctx,
            `Состав команды ${object.name}: ` +
              delta.map((d) => `${d.include ? 'добавлен' : 'убран'} ${d.person.name}`).join('; '),
          );
          return { changedIds: delta.map((d) => d.id), pendingApartmentIds };
        },
      );
    },
  };
}
