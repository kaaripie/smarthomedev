import { createRegistryApi } from '../api/registry.mjs';
import { createHeadStageApi } from './head-stage-api.mjs';
import { createDemoStore, ApiError } from '../api/demo.mjs';
import {
  createUsersObjectMethods,
  ensureUsersObjectState,
  primaryRoleOf,
} from '../users_object/methods.mjs';
import { availableObjects, context } from '../users_object/rules.mjs';
import { createShipmentService } from '../shipments_service/shipment-api.mjs';
import { createTemplateMethods } from '../templates/application-methods.mjs';
import { apartmentLayoutNotices } from '../templates/layout-notices.mjs';
import { createTemplateEditorMethods } from '../template_editor/application-methods.mjs';
import { roles } from '../domain.mjs';
import { createApartmentMethods } from '../registry/apartment-server.mjs';

// Подпись объекта в реестре (для демо-объекта o1 — как в v8.12).
const objectLabel = (obj) =>
  obj.name === 'Объект 1' && obj.id === 'o1' ? 'Объект 1 · Демонстрационный объект' : obj.name;

// Версии шаблонов из исходного сида реестра хранят только имя и номер; для редактора это пустой
// состав (комната «Без комнаты», без устройств и сценариев). В хранилище попадает только вместе с
// первой записью команды редактора.
function withEditableTemplates(state) {
  for (const item of state.templates || []) {
    if (!Array.isArray(item.rooms) || item.rooms[0]?.id !== 'r0')
      item.rooms = [{ id: 'r0', name: 'Без комнаты' }, ...(item.rooms || [])];
    item.positions ||= [];
    item.scenarios ||= [];
  }
  return state;
}

const denied = () => new ApiError('FORBIDDEN', 'Нет права на операцию');
const missing = () => new ApiError('NOT_FOUND', 'Запись недоступна');

// Each adapter instance stands for one demonstration login. Request payloads never select an
// identity. Object membership and activity are looked up again before every business operation.
export function createDemoApplicationApi(storage) {
  const store = createDemoStore(storage);
  const read = () => ensureUsersObjectState(store.read());
  const deps = { ...store, read };
  const legacy = { ...createRegistryApi(storage), ...createHeadStageApi(storage) };
  const users = createUsersObjectMethods(deps);
  const shipments = createShipmentService(deps);
  const apartments = createApartmentMethods(deps);
  // Один актор сессии для списка и редактора шаблонов: учётная запись демонстрационного входа.
  function templateActor(input, view) {
    const person = view.people.find((item) => item.id === actorId);
    if (!person || !person.roles.includes(input.role)) return null;
    return person.roles.includes('admin')
      ? { ...person, objects: view.objects.map((object) => object.id) }
      : person;
  }
  const templates = {
    ...createTemplateMethods({ ...deps, resolveActor: templateActor }),
    ...createTemplateEditorMethods({
      ...deps,
      resolveActor: templateActor,
      prepare: withEditableTemplates,
    }),
  };
  let actorId = 'engineer';
  function resolve(input = {}, { global = false, active = true } = {}) {
    const state = read();
    const ctx = context(state, actorId);
    if (!ctx.me) throw new ApiError('AUTH_REQUIRED', 'Требуется вход в систему');
    if (active && !ctx.me.active) throw denied();
    const role = primaryRoleOf(ctx.me);
    const ids = availableObjects(ctx).map((obj) => obj.id);
    if ((input.role && input.role !== role) || (input.actorId && input.actorId !== actorId))
      throw denied();
    const objectId = input.objectId ?? ids[0] ?? '';
    if (!global && !ids.includes(objectId)) throw missing();
    const session = { actorId, role, displayName: ctx.me.name, objectIds: ids };
    const request = { ...input, ...session, objectId };
    return { state, session, request, objectId, person: ctx.me };
  }
  const api = {
    mode: 'demo',
    listDemoAccounts: users.listDemoAccounts,
    async switchDemoAccount({ actorId: next }) {
      if (!read().people.some((person) => person.id === next && person.active)) throw denied();
      actorId = next;
      return { actorId };
    },
    async getRegistry(input = {}) {
      const { state, session, objectId, person } = resolve(input);
      const obj = state.objects.find((item) => item.id === objectId);
      if (obj.type !== 'apt') throw missing();
      const dto = await legacy.getRegistry();
      const developer = person.roles.some((role) => role === 'dev' || role === 'manager');
      const rows = dto.rows
        .filter((row) => row.obj === objectId && (!developer || row.shipped))
        .map((row) => ({
          ...row,
          workerLabel: state.people.find((p) => p.id === row.worker)?.name || row.workerLabel,
          layoutNotices: apartmentLayoutNotices(row, state.templates, person),
        }));
      const staff = state.people.filter(
        (employee) =>
          employee.active && employee.roles.includes('tech') && employee.objects.includes(objectId),
      );
      const visibleWorkers = staff.filter(
        (employee) => !developer || rows.some((row) => row.worker === employee.id),
      );
      return {
        ...dto,
        rows,
        objectId,
        objectLabel: objectLabel(obj),
        workers: visibleWorkers.map((person) => ({
          id: person.id,
          name: person.name,
          primaryRole: primaryRoleOf(person),
        })),
        templates: dto.templates.filter(
          (tpl) => tpl.obj === objectId && (!developer || rows.some((row) => row.tpl === tpl.id)),
        ),
        roles,
        capabilities: { [session.role]: dto.capabilities[session.role] },
        session: { actorId: session.actorId, role: session.role, displayName: session.displayName },
      };
    },
    // Explicit, demo-only reset remains usable to recover corrupted local storage.
    resetDemo: legacy.resetDemo,
    async loadDemo(expectedRevision) {
      const { session } = resolve({ objectId: 'o1' });
      if (session.role !== 'tech') throw denied();
      return legacy.loadDemo(expectedRevision);
    },
  };
  for (const [name, method] of Object.entries(users)) {
    if (name === 'listDemoAccounts') continue;
    api[name] = async (input = {}) => {
      const workspace = name === 'getWorkspace';
      const global =
        workspace ||
        ['getProfile', 'updateClientContact', 'reserveObjectId', 'createObject'].includes(name);
      const { request } = resolve(input, { global, active: !workspace });
      return method(request);
    };
  }
  for (const [name, method] of Object.entries(templates)) {
    api[name] = async (input = {}) => method(resolve(input).request);
  }
  // UC-02: объект и роль — только из сессии; квартиры создаются лишь в доступном объекте-«квартирах».
  for (const [name, method] of Object.entries(apartments)) {
    api[name] = async (input = {}) => {
      const { state, request, objectId } = resolve(input);
      const obj = state.objects.find((item) => item.id === objectId);
      if (obj?.type !== 'apt') throw missing();
      // Журнал v8.12 пишет имя объекта (O().name), а не подпись реестра.
      return method({ ...request, objectLabel: obj.name });
    };
  }
  for (const [name, method] of Object.entries(shipments)) {
    api[name] = async (input = {}) => {
      const { session, request, state, objectId } = resolve(input);
      if (state.objects.find((item) => item.id === objectId)?.type !== 'apt') throw missing();
      return method(session, request);
    };
  }
  for (const [name, method] of Object.entries(legacy)) {
    if (Object.hasOwn(api, name)) continue;
    api[name] = async (input = {}) => {
      const { state, session, request, objectId } = resolve(input);
      if (session.role === 'dev' || session.role === 'manager') throw denied();
      const ids = [
        ...(input.rowId ? [input.rowId] : []),
        ...(Array.isArray(input.ids) ? input.ids : []),
      ];
      if (ids.some((id) => !state.rows.some((row) => row.id === id && row.obj === objectId)))
        throw missing();
      if (
        name === 'assign' &&
        input.kind === 'worker' &&
        !state.people.some(
          (person) =>
            person.id === input.targetId &&
            person.active &&
            person.roles.includes('tech') &&
            person.objects.includes(objectId),
        )
      )
        throw missing();
      return method(request);
    };
  }
  return Object.freeze(api);
}
