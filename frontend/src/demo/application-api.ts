import type {
  ActorInput,
  ActorView,
  CabinetObject,
  CabinetState,
  Person,
  Role,
  Row,
  KeyValueStorage,
  Session,
} from '../types/domain.ts';
import type { StandDeps } from './stand-events.ts';
import type { AssemblyCompletionBlocker } from '../shipments_service/service-rules.ts';
import type { InvitationDeps } from '../resident/invitation-methods.ts';
import type { ReturnToWorkInput } from '../returns/return-to-work.ts';
import { createRegistryApi } from '../api/registry.ts';
import { workArchiveView } from '../archive/work-records.ts';
import { createHeadStageApi } from './head-stage-api.ts';
import { createDemoStore, ApiError } from '../api/demo.ts';
import { objectTechnicians } from '../api/object-technicians.ts';
import {
  createUsersObjectMethods,
  ensureUsersObjectState,
  primaryRoleOf,
} from '../users_object/methods.ts';
import {
  apartmentFundCapable,
  availableObjects,
  context,
  isExternalRole,
  templateAssignCapable,
  side,
  workerAssignCapable,
} from '../users_object/rules.ts';
import { createShipmentService } from '../shipments_service/shipment-api.ts';
import { createServiceRequestService } from '../shipments_service/service-api.ts';
import { createTemplateMethods } from '../templates/application-methods.ts';
import { liveTelemetry, projectRegistryRow } from '../api/registry-row-contract.ts';
import { createTemplateEditorMethods } from '../template_editor/application-methods.ts';
import { roles } from '../domain.ts';
import { createApartmentMethods } from '../registry/apartment-server.ts';
import {
  canEditApartmentParams,
  createApartmentParamsMethods,
} from '../registry/apartment-params.ts';
import { createApartmentDeleteMethods } from '../registry/apartment-delete.ts';
import { createInstallCheckMethods, installCheckLabel } from '../install_check/install-check.ts';
import { OBJECT_ARCHIVED, objectLifecycleTexts } from '../users_object/object-lifecycle.ts';
import { finishFlowAdapter } from '../api/device-pairing.ts';
import { createDemoDevicePairingApi, createDemoPairingGateway } from './device-pairing-demo.ts';
import { createAssemblyFinishApi } from '../assembly_finish/demo-api.ts';
import { invalidateFinish, finishFlowAdapterFrom } from '../assembly_finish/projection.ts';
import { defaultResetDependent } from '../api/head-binding.ts';
import { createHeadBindingDemoMethods } from './head-binding-demo.ts';
import { standEvents } from './stand-events.ts';
import { OWNER_REQUIRED, ownerRequiredText } from '../api/assembly-owner.ts';
import { resetDeviceResults, filterDeviceTelemetry } from '../api/device-checks.ts';
import { createReturnToWork } from '../returns/return-to-work.ts';
import { publicServiceContexts } from '../api/service-assembly.ts';
import { assemblyCompletionBlocker } from '../assembly_finish/completion.ts';

const serviceFinishFlow = finishFlowAdapterFrom(finishFlowAdapter);
// Блокер завершения сервиса = предикат мастера (шаги → проверки → лишние устройства).
// service-api демо всегда передаёт состояние, с которым выполняет команду.
const serviceAssemblyBlocker = (
  row: Row,
  state: CabinetState | null,
  { request }: Partial<Parameters<AssemblyCompletionBlocker>[2]> = {},
) => assemblyCompletionBlocker(row, state as CabinetState, { flow: serviceFinishFlow, request });

// Строка «У жителя»: архивная проекция (замороженные значения приоритетны) плюс поля отчёта
// v8.12, которые контракт RESIDENT_ROW_FIELDS оставляет (реквизиты передачи, причины внимания,
// контекст сервиса). Остальное отсекает allowlist registry-row-contract.
const RESIDENT_REPORT_KEYS = [
  'templateFamily',
  'shipdate',
  'basis',
  'workflow',
  'workCase',
  'attentionReasons',
];
function listRow(row: Row) {
  const archived = archiveRegistryRow(row);
  if (!row.resident) return archived;
  const report = Object.fromEntries(
    RESIDENT_REPORT_KEYS.filter((key) => key in row).map((key) => [
      key,
      (row as unknown as Record<string, unknown>)[key],
    ]),
  );
  return { ...report, ...archived, workerLabel: row.workerLabel };
}

// Подпись объекта в реестре (для демо-объекта o1 — как в v8.12).
const objectLabel = (obj: CabinetObject) =>
  obj.name === 'Объект 1' && obj.id === 'o1' ? 'Объект 1 · Демонстрационный объект' : obj.name;

// Версии шаблонов из исходного сида реестра хранят только имя и номер; для редактора это пустой
// состав (комната «Без комнаты», без устройств и сценариев). В хранилище попадает только вместе с
// первой записью команды редактора.
function withEditableTemplates(state: CabinetState) {
  for (const item of state.templates || []) {
    if (!Array.isArray(item.rooms) || item.rooms[0]?.id !== 'r0')
      item.rooms = [{ id: 'r0', name: 'Без комнаты' }, ...(item.rooms || [])];
    item.positions ||= [];
    item.scenarios ||= [];
  }
  return state;
}
import { archiveProjection, archiveRegistryRow } from '../archive/projection.ts';
import { assemblyWorkspace } from '../api/assembly-workspace.ts';
import { createResidentInvitationMethods } from '../resident/invitation-methods.ts';

const denied = () => new ApiError('FORBIDDEN', 'Нет права на операцию');
const missing = () => new ApiError('NOT_FOUND', 'Запись недоступна');
const workCommands = new Set([
  'startAssembly',
  'changeWorkSession',
  'confirmHeadIdentity',
  'confirmHeadMarking',
  'recordHeadCheck',
  // UC-07/UC-08 (assembly_flow): работа на объекте по праву наладчика, а не по основной роли.
  'startDevicePairing',
  'stopDevicePairing',
  'rejectPairedDevice',
  'removeExtraDevice',
  'applyDeviceSettings',
  'sendDeviceCommand',
  'setDeviceCheck',
  'recordDeviceLabelPrint',
  'recordChannelFailure',
  'retryChannel',
]);
const canWork = (person: Person) =>
  person.active &&
  person.roles.includes('tech') &&
  !person.roles.some((r) => r === 'admin' || r === 'manager');

/** Параметры демо-адаптера: хранилище вкладки и подмены для тестов. */
export interface DemoApplicationOptions
  extends Pick<InvitationDeps, 'now' | 'random' | 'serviceOpenFor'> {
  tabSession?: KeyValueStorage;
  standDelay?: number;
}

/**
 * Тело операции, как его прислал экран. Поля читает маршрутизатор (права и принадлежность
 * квартиры объекту), остальное проверяют методы областей.
 */
interface DemoInput {
  role?: string;
  actorId?: string;
  objectId?: string;
  rowId?: string;
  ids?: unknown;
  action?: unknown;
  assigneeId?: unknown;
  kind?: unknown;
  targetId?: unknown;
  [field: string]: unknown;
}

/** Сессия демо-входа: роль и объекты — из учётной записи, не из тела запроса. */
type DemoSession = Session & { displayName: string };
/** Тело после подстановки сессии: actorId/role/objectId — доверенные. */
type DemoRequest = DemoInput & DemoSession & { objectId: string };

/**
 * Таблица методов области для маршрутизатора: каждый метод принимает тело своего маршрута,
 * маршрутизатор передаёт его как есть (форма тела — контракт области, не роутера).
 */
type RequestTable = Record<string, (request: DemoRequest) => unknown>;
type SessionTable = Record<string, (session: Session, request: DemoRequest) => unknown>;
/** Результат команды для эмулятора стенда (startDevicePairing возвращает sessionId). */
type StandResult = Parameters<ReturnType<typeof standEvents>['after']>[2];
type PairingEmit = Awaited<ReturnType<StandDeps['devices']['demoEmitPairingDevice']>>;
const table = <T extends object, R>(methods: T) => methods as unknown as R;

// Each adapter instance stands for one demonstration login. Request payloads never select an
// identity. Object membership and activity are looked up again before every business operation.
export function createDemoApplicationApi(
  storage: KeyValueStorage,
  options: DemoApplicationOptions = {},
) {
  const store = createDemoStore(storage);
  const read = () => ensureUsersObjectState(store.read());
  const deps = { ...store, read };
  const legacy = {
    ...createRegistryApi(storage),
    ...createHeadStageApi(storage),
    // Применение настроек в прототипе длится 5 секунд.
    ...createDemoDevicePairingApi(storage, createDemoPairingGateway({ settingsDelay: 5000 }), {
      invalidateFinish,
    }),
    ...createAssemblyFinishApi(storage, { flow: finishFlowAdapterFrom(finishFlowAdapter) }),
  };
  const users = createUsersObjectMethods(deps);
  const shipments = createShipmentService(deps);
  // UC-18: завершение сервиса проверяет мастер наладки (assemblyCompletionBlocker); без
  // явного '' от него закрытие fail closed.
  const services = createServiceRequestService({
    ...deps,
    assemblyBlocker: serviceAssemblyBlocker,
  });
  const apartments = {
    ...createApartmentMethods(deps),
    ...createApartmentParamsMethods(deps),
    ...createApartmentDeleteMethods(deps),
  };
  // Сброс Hn каскадом: привязки и результаты UC-08 зависимых приборов, итоговые проверки/упаковка.
  const headBinding = createHeadBindingDemoMethods({
    ...deps,
    resetDependent(row: Row, code: string) {
      defaultResetDependent(row, code);
      resetDeviceResults(row, code);
    },
    invalidateFinish,
  });
  // Один актор сессии для списка и редактора шаблонов: учётная запись демонстрационного входа.
  function templateActor(input: ActorInput, view: ActorView) {
    const person = view.people.find((item) => item.id === actorId);
    if (!person || !person.roles.includes(input.role as Role)) return null;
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
  // Приглашения жителя (UC-19) и ответственный менеджер — над тем же состоянием ЛК.
  // options.now/options.random нужны только тестам.
  const resident = createResidentInvitationMethods({
    ...deps,
    ...(options.now && { now: options.now }),
    ...(options.random && { random: options.random }),
    ...(options.serviceOpenFor && { serviceOpenFor: options.serviceOpenFor }),
  });
  let actorId = options.tabSession?.getItem('cabinet-demo-actor') || 'engineer';
  const notify = () => globalThis.dispatchEvent?.(new Event('cabinet:registry-update'));
  const stand = standEvents({
    read,
    resolve,
    // Запросы стенда — тела рабочих команд с actorId/code сессии; методы областей требуют их
    // на уровне типа, StandInput — нет.
    heads: headBinding as unknown as StandDeps['heads'],
    devices: legacy as unknown as StandDeps['devices'],
    notify,
    delay: options.standDelay,
  });
  function resolve(input: DemoInput = {}, { global = false, active = true } = {}) {
    const state = read();
    const ctx = context(state, actorId);
    if (!ctx.me) throw new ApiError('AUTH_REQUIRED', 'Требуется вход в систему');
    if (active && !ctx.me.active) throw denied();
    // primaryRoleOf → null только у записи без ролей; такая сессия не проходит проверки ролей.
    const role = primaryRoleOf(ctx.me) as Role;
    const ids = availableObjects(ctx).map((obj) => obj.id);
    if ((input.role && input.role !== role) || (input.actorId && input.actorId !== actorId))
      throw denied();
    const objectId = input.objectId ?? ids[0] ?? '';
    if (!global && !ids.includes(objectId)) throw missing();
    const session: DemoSession = { actorId, role, displayName: ctx.me.name, objectIds: ids };
    const request: DemoRequest = { ...input, ...session, objectId };
    return { state, session, request, objectId, person: ctx.me };
  }
  if (options.tabSession?.getItem('cabinet-demo-actor')) stand.resume(actorId);
  const api = {
    ...createReturnToWork({
      resolve: (input: ReturnToWorkInput) => resolve({ ...input }),
      save: store.save,
      ApiError,
    }),
    mode: 'demo',
    async getWorkArchive(input: DemoInput = {}) {
      const { state, session, objectId } = resolve(input);
      return workArchiveView(state, session, objectId, input.rowId, ApiError);
    },
    async getApartmentArchive(input: DemoInput = {}) {
      const { state, session, objectId } = resolve(input);
      const row = state.rows.find((r) => r.obj === objectId && r.id === input.rowId);
      if (!row || (isExternalRole(session.role) && !row.shipped)) throw missing();
      return archiveProjection(state, row, session);
    },
    async getApartmentWorkspace(input: DemoInput = {}) {
      const { state, session, objectId, person } = resolve(input);
      const row = state.rows.find((item) => item.obj === objectId && item.id === input.rowId);
      if (!row || (person.roles.some(isExternalRole) && !row.shipped)) throw missing();
      return assemblyWorkspace(state, row, session);
    },
    listDemoAccounts: users.listDemoAccounts,
    async switchDemoAccount({ actorId: next }: { actorId: string }) {
      if (!read().people.some((person) => person.id === next && person.active)) throw denied();
      actorId = next;
      stand.clear();
      options.tabSession?.setItem('cabinet-demo-actor', next);
      if (options.tabSession) stand.resume(next);
      return { actorId };
    },
    async getRegistry(input: DemoInput = {}) {
      const { state, session, objectId, person } = resolve(input);
      // resolve без global пропускает только доступный объект — он есть в state.objects.
      const obj = state.objects.find((item) => item.id === objectId)!;
      if (obj.type !== 'apt') throw missing();
      const dto = await legacy.getRegistry();
      const developer = person.roles.some(isExternalRole);
      const rows = dto.rows
        .filter((row) => row.obj === objectId && (!developer || row.shipped))
        .map((row) =>
          // Контракт строки по стороне/состоянию (registry-row-contract): allowlist поверх
          // архивной проекции (archive_handoff: без readySnapshot/handoffReceipt в списке).
          projectRegistryRow(
            listRow({
              ...row,
              // Р-138: ярлык «Проверен» – дата и ФИО отметившего, без id учётной записи.
              installCheck: installCheckLabel(state, row),
              workerLabel:
                row.kitKey === 'packed'
                  ? row.workerLabel
                  : state.people.find((p) => p.id === row.worker)?.name || row.workerLabel,
              // «Параметры квартиры» (proto canEditApartmentParams): кнопку показывает только
              // сервер. Внешний и архивный allowlist (registry-row-contract) поле отсекает.
              paramsEditable: canEditApartmentParams(row, {
                roles: person.roles,
                objectId,
                services: state.services,
              }),
            }),
            { external: developer, templates: state.templates },
          ),
        );
      // Поиски/долги — только по рабочим строкам интегратора (не «У жителя», не внешним).
      const visibleTelemetry = (filtered: ReturnType<typeof filterDeviceTelemetry>) => ({
        ...filtered,
        ...liveTelemetry(filtered, filtered.rows, { external: developer }),
      });
      // Демо-состояние всегда содержит справочник учётных записей (ensureUsersObjectState).
      const staff = objectTechnicians(state, objectId) as Person[];
      const visibleWorkers = staff.filter(
        (employee) => !developer || rows.some((row) => row.worker === employee.id),
      );
      return {
        ...dto,
        ...visibleTelemetry(filterDeviceTelemetry(dto, rows, { objectId, external: developer })),
        // UC-18 × UC-08: одна позитивная capability {active:true} своей законной рабочей строки
        // (без id/текста/автора заявки). Внешней стороне, не-наладчику и чужим строкам — пусто.
        // Решает по-прежнему сервер (serviceAssemblyContext).
        serviceContexts: developer
          ? {}
          : publicServiceContexts(state, rows, {
              actorId: session.actorId,
              // Тот же доверенный грант, что у рабочих команд (canWork + наладчик объекта):
              // совмещённый РП+наладчик получает capability своей строки, обычный РП — нет.
              technician: canWork(person) && staff.some((p) => p.id === person.id),
            }),
        objectId,
        objectLabel: objectLabel(obj),
        objectInfo: { id: obj.id, name: obj.name, address: obj.address || '' },
        workers: visibleWorkers.map((person) => ({
          id: person.id,
          name: person.name,
          primaryRole: primaryRoleOf(person),
        })),
        templates: dto.templates.filter(
          (tpl) => tpl.obj === objectId && (!developer || rows.some((row) => row.tpl === tpl.id)),
        ),
        roles,
        capabilities: {
          [session.role]: {
            ...dto.capabilities[session.role],
            commission: canWork(person) && staff.some((p) => p.id === person.id),
            // v8.12 mayAssignApartmentTemplate / mayAssignWorker.
            template: templateAssignCapable({ roles: person.roles }),
            worker: workerAssignCapable({ roles: person.roles }),
            // UC-02 (Р-02): квартиры заводят Администратор и инженер – по всем ролям аккаунта в
            // доступном объекте, а не по основной роли сессии. В архивном объекте (Р-04) – нельзя.
            apartments: apartmentFundCapable({ roles: person.roles }) && obj.archived !== true,
          },
        },
        session: {
          actorId: session.actorId,
          role: session.role,
          roles: [...person.roles].sort(),
          displayName: session.displayName,
        },
      };
    },
    // Explicit, demo-only reset remains usable to recover corrupted local storage.
    resetDemo: legacy.resetDemo,
    async loadDemo(expectedRevision: number) {
      const { session } = resolve({ objectId: 'o1' });
      if (session.role !== 'tech') throw denied();
      return legacy.loadDemo(expectedRevision);
    },
    async loadPairingDemo(expectedRevision: number) {
      const { session } = resolve({ objectId: 'o1' });
      if (session.role !== 'tech') throw denied();
      return legacy.loadPairingDemo(expectedRevision);
    },
  };
  // Операции областей добавляются по имени; поверхность целиком описывает CabinetApi
  // (api/types/cabinet-api.ts), к которому приводит api/application.ts.
  const routes = api as unknown as Record<string, unknown>;
  for (const [name, method] of Object.entries(table<typeof users, RequestTable>(users))) {
    if (name === 'listDemoAccounts') continue;
    routes[name] = async (input: DemoInput = {}) => {
      const workspace = name === 'getWorkspace';
      const global =
        workspace ||
        ['getProfile', 'updateClientContact', 'reserveObjectId', 'createObject'].includes(name);
      const { request } = resolve(input, { global, active: !workspace });
      return method(request);
    };
  }
  for (const [name, method] of Object.entries(table<typeof templates, RequestTable>(templates))) {
    routes[name] = async (input: DemoInput = {}) => method(resolve(input).request);
  }
  // Р-138 «Проверка монтажа»: роль и автор отметки – только из сессии.
  const installCheck = createInstallCheckMethods(deps);
  routes.setInstallCheck = async (input: DemoInput = {}) =>
    installCheck.setInstallCheck(resolve(input).request);
  // UC-02: объект и роль — только из сессии; квартиры создаются лишь в доступном объекте-«квартирах».
  for (const [name, method] of Object.entries(table<typeof apartments, RequestTable>(apartments))) {
    routes[name] = async (input: DemoInput = {}) => {
      const { state, request, objectId, person } = resolve(input);
      const obj = state.objects.find((item) => item.id === objectId);
      if (obj?.type !== 'apt') throw missing();
      // Р-04: в архивном объекте состав квартир не меняется (параметры – по правилам квартиры).
      if (obj.archived === true && name !== 'updateApartmentParams')
        throw Object.assign(new ApiError('BLOCKED', objectLifecycleTexts.archived), {
          reason: OBJECT_ARCHIVED,
        });
      // Журнал v8.12 пишет имя объекта (O().name), а не подпись реестра. roles — из учётной
      // записи сессии; присланные в теле roles затираются.
      return method({ ...request, roles: [...person.roles], objectLabel: obj.name });
    };
  }
  // UC-06: наладчик и квартира — из сессии; квартира должна принадлежать выбранному объекту.
  // Право — единый доверенный грант наладчика на объекте (как workCommands), а не основная роль
  // навигации: совмещённый РП+наладчик работает на назначенной себе квартире; обычные РП/admin,
  // admin/manager и пользователь без членства в объекте получают FORBIDDEN. Чужую назначенную
  // квартиру блокирует доменная проверка исполнителя (workSessionReason).
  for (const [name, method] of Object.entries(
    table<typeof headBinding, RequestTable>(headBinding),
  )) {
    routes[name] = async (input: DemoInput = {}) => {
      const { state, request, objectId, person } = resolve(input);
      if (!canWork(person) || !person.objects.includes(objectId)) throw denied();
      if (!state.rows.some((row) => row.id === input.rowId && row.obj === objectId))
        throw missing();
      const trusted: DemoRequest = { ...request, role: 'tech' };
      const result = await method(name === 'getHeadBinding' ? { ...trusted, demo: true } : trusted);
      if (name === 'demoCreateServiceHome') await stand.stock(request);
      stand.after(name, request, result as StandResult);
      return result;
    };
  }
  for (const [name, method] of Object.entries(table<typeof resident, RequestTable>(resident))) {
    routes[name] = async (input: DemoInput = {}) => {
      const { request, state, objectId } = resolve(input);
      if (state.objects.find((item) => item.id === objectId)?.type !== 'apt') throw missing();
      return method(request);
    };
  }
  for (const [name, method] of Object.entries(table<typeof shipments, SessionTable>(shipments))) {
    routes[name] = async (input: DemoInput = {}) => {
      const { session, request, state, objectId } = resolve(input);
      if (state.objects.find((item) => item.id === objectId)?.type !== 'apt') throw missing();
      return method(session, request);
    };
  }
  for (const [name, method] of Object.entries(table<typeof services, SessionTable>(services))) {
    routes[name] = async (input: DemoInput = {}) => {
      const { session, request, state, objectId, person } = resolve(input);
      if (state.objects.find((item) => item.id === objectId)?.type !== 'apt') throw missing();
      return method({ ...session, roles: [...person.roles] }, request);
    };
  }
  for (const [name, method] of Object.entries(table<typeof legacy, RequestTable>(legacy))) {
    if (Object.hasOwn(api, name)) continue;
    routes[name] = async (input: DemoInput = {}) => {
      const { state, session, request, objectId, person } = resolve(input);
      // Операции интегратора: сторона застройщика (в т. ч. смешанная запись) — отказ. Исключение –
      // назначение и снятие шаблона квартирам Администратором (Р-106).
      const templateAssignment =
        ['previewAssignment', 'assign'].includes(name) &&
        ['template', 'clear-template'].includes(input.kind as string) &&
        templateAssignCapable({ roles: person.roles });
      if (side(person) === 'developer' && !templateAssignment) throw denied();
      const ids = [
        ...(input.rowId ? [input.rowId] : []),
        ...(Array.isArray(input.ids) ? input.ids : []),
      ];
      if (ids.some((id) => !state.rows.some((row) => row.id === id && row.obj === objectId)))
        throw missing();
      if (input.rowId && state.rows.some((row) => row.id === input.rowId && row.resident))
        throw new ApiError('FORBIDDEN', 'Проект принят жителем. Изменения запрещены.');
      if (
        name === 'takeAvailableApartment' &&
        (session.role !== 'tech' || !canWork(person) || !person.objects.includes(objectId))
      )
        throw denied();
      if (workCommands.has(name)) {
        if (
          name === 'changeWorkSession' &&
          input.action === 'pause' &&
          ['rp', 'engineer'].includes(session.role) &&
          state.rows.some((r) => r.id === input.rowId && r.shipped && r.service)
        )
          return method(request);
        if (
          name === 'startAssembly' &&
          Object.hasOwn(input, 'assigneeId') &&
          person.roles.includes('rp')
        ) {
          if (!input.assigneeId) throw new ApiError(OWNER_REQUIRED, ownerRequiredText);
          if (
            !state.people.some(
              (p) => p.id === input.assigneeId && canWork(p) && p.objects.includes(objectId),
            )
          )
            throw new ApiError(OWNER_REQUIRED, 'Нужен действующий наладчик этого объекта');
          // Первая подготовка от имени РП не создаёт события стенда от имени другого аккаунта.
          return method({ ...request, role: 'rp' });
        }
        if (!canWork(person) || !person.objects.includes(objectId)) throw denied();
        const result = await method({ ...request, role: 'tech', roles: [...person.roles] });
        if (name === 'startAssembly') await stand.stock(request);
        const before = state.rows.find((row) => row.id === request.rowId);
        if (
          before?.phase !== 'devices' ||
          (name === 'changeWorkSession' && input.action === 'resume') ||
          name === 'applyDeviceSettings'
        )
          await stand.activeSensors(request);
        stand.after(name, request, result as StandResult);
        return result;
      }
      if (name === 'assign' && input.kind === 'worker' && !input.targetId) {
        if (!workerAssignCapable({ roles: person.roles })) throw denied();
        throw new ApiError(OWNER_REQUIRED, ownerRequiredText);
      }
      if (
        name === 'assign' &&
        input.kind === 'worker' &&
        !state.people.some(
          (item) =>
            item.id === input.targetId &&
            item.active &&
            item.roles.includes('tech') &&
            item.objects.includes(objectId),
        )
      )
        throw missing();
      // roles — из учётной записи сессии; присланные в теле roles затираются.
      const result = await method({ ...request, roles: [...person.roles] });
      if (name === 'demoEmitPairingDevice' && (result as PairingEmit).outcome === 'bound')
        await stand.sensor(request, (result as PairingEmit).code as string);
      return result;
    };
  }
  return Object.freeze(api);
}
