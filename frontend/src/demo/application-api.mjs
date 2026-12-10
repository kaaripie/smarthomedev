import { createRegistryApi } from '../api/registry.mjs';
import { workArchiveView } from '../archive/work-records.mjs';
import { createHeadStageApi } from './head-stage-api.mjs';
import { createDemoStore, ApiError } from '../api/demo.mjs';
import { objectTechnicians } from '../api/object-technicians.mjs';
import {
  createUsersObjectMethods,
  ensureUsersObjectState,
  primaryRoleOf,
} from '../users_object/methods.mjs';
import { availableObjects, context, side, workerAssignCapable } from '../users_object/rules.mjs';
import { createShipmentService } from '../shipments_service/shipment-api.mjs';
import { createServiceRequestService } from '../shipments_service/service-api.mjs';
import { createTemplateMethods } from '../templates/application-methods.mjs';
import { apartmentLayoutNotices } from '../templates/layout-notices.mjs';
import { liveTelemetry, projectRegistryRow } from '../api/registry-row-contract.mjs';
import { createTemplateEditorMethods } from '../template_editor/application-methods.mjs';
import { roles } from '../domain.mjs';
import { createApartmentMethods } from '../registry/apartment-server.mjs';
import {
  canEditApartmentParams,
  createApartmentParamsMethods,
  engineerCapable,
} from '../registry/apartment-params.mjs';
import { finishFlowAdapter } from '../api/device-pairing.mjs';
import { createDemoDevicePairingApi, createDemoPairingGateway } from './device-pairing-demo.mjs';
import { createAssemblyFinishApi } from '../assembly_finish/demo-api.mjs';
import { invalidateFinish, finishFlowAdapterFrom } from '../assembly_finish/projection.mjs';
import { defaultResetDependent } from '../api/head-binding.mjs';
import { createHeadBindingDemoMethods } from './head-binding-demo.mjs';
import { standEvents } from './stand-events.mjs';
import { OWNER_REQUIRED, ownerRequiredText } from '../api/assembly-owner.mjs';
import { resetDeviceResults, filterDeviceTelemetry } from '../api/device-checks.mjs';
import { createManualReturns } from '../returns/manual-return.mjs';
import { packingProof } from '../returns/packing-proof.mjs';
import { publicServiceContexts } from '../api/service-assembly.mjs';
import { assemblyCompletionBlocker } from '../assembly_finish/completion.mjs';

const serviceFinishFlow = finishFlowAdapterFrom(finishFlowAdapter);
// Блокер завершения сервиса = предикат мастера (шаги → проверки → лишние устройства).
const serviceAssemblyBlocker = (row, state, { request } = {}) =>
  assemblyCompletionBlocker(row, state, { flow: serviceFinishFlow, request });

// Строка «У жителя»: архивная проекция (замороженные значения приоритетны) плюс поля отчёта
// v8.12, которые контракт RESIDENT_ROW_FIELDS оставляет (реквизиты передачи, причины внимания,
// контекст сервиса). Остальное отсекает allowlist registry-row-contract.
const RESIDENT_REPORT_KEYS = [
  'templateFamily',
  'templateLayoutRevision',
  'shipdate',
  'basis',
  'problem',
  'workflow',
  'workCase',
  'attentionReasons',
];
function listRow(row) {
  const archived = archiveRegistryRow(row);
  if (!row.resident) return archived;
  const report = Object.fromEntries(
    RESIDENT_REPORT_KEYS.filter((key) => key in row).map((key) => [key, row[key]]),
  );
  return { ...report, ...archived, workerLabel: row.workerLabel };
}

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
import { archiveProjection, archiveRegistryRow } from '../archive/projection.mjs';
import { assemblyWorkspace } from '../api/assembly-workspace.mjs';
import { createResidentInvitationMethods } from '../resident/invitation-methods.mjs';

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
  // UC-12 (proto changeActor: has('tech') + назначенный наладчик): по праву наладчика.
  'startChangeWork',
  'confirmChangeReturn',
  'finishDisassembly',
  'setChangeTask',
  'finishChangeWork',
  'continueVersionWork',
]);
const canWork = (person) =>
  person.active &&
  person.roles.includes('tech') &&
  !person.roles.some((r) => r === 'dev' || r === 'manager');

// Each adapter instance stands for one demonstration login. Request payloads never select an
// identity. Object membership and activity are looked up again before every business operation.
export function createDemoApplicationApi(storage, options = {}) {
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
  const apartments = { ...createApartmentMethods(deps), ...createApartmentParamsMethods(deps) };
  // Сброс Hn каскадом: привязки и результаты UC-08 зависимых приборов, итоговые проверки/упаковка.
  const headBinding = createHeadBindingDemoMethods({
    ...deps,
    resetDependent(row, code) {
      defaultResetDependent(row, code);
      resetDeviceResults(row, code);
    },
    invalidateFinish,
  });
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
    heads: headBinding,
    devices: legacy,
    notify,
    delay: options.standDelay,
  });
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
  if (options.tabSession?.getItem('cabinet-demo-actor')) stand.resume(actorId);
  const api = {
    ...createManualReturns({
      resolve,
      save: store.save,
      ApiError,
      proven: (state, row) => packingProof(state, row, finishFlowAdapterFrom(finishFlowAdapter)),
    }),
    mode: 'demo',
    async getWorkArchive(input = {}) {
      const { state, session, objectId } = resolve(input);
      return workArchiveView(state, session, objectId, input.rowId, ApiError);
    },
    async getApartmentArchive(input = {}) {
      const { state, session, objectId } = resolve(input);
      const row = state.rows.find((r) => r.obj === objectId && r.id === input.rowId);
      if (!row || (['dev', 'manager'].includes(session.role) && !row.shipped)) throw missing();
      return archiveProjection(state, row, session);
    },
    async getApartmentWorkspace(input = {}) {
      const { state, session, objectId, person } = resolve(input);
      const row = state.rows.find((item) => item.obj === objectId && item.id === input.rowId);
      if (!row || (person.roles.some((r) => r === 'dev' || r === 'manager') && !row.shipped))
        throw missing();
      return assemblyWorkspace(state, row, session, { previous: input.previous === true });
    },
    listDemoAccounts: users.listDemoAccounts,
    async switchDemoAccount({ actorId: next }) {
      if (!read().people.some((person) => person.id === next && person.active)) throw denied();
      actorId = next;
      stand.clear();
      options.tabSession?.setItem('cabinet-demo-actor', next);
      if (options.tabSession) stand.resume(next);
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
        .map((row) =>
          // Контракт строки по стороне/состоянию (registry-row-contract): allowlist поверх
          // архивной проекции (archive_handoff: без readySnapshot/handoffReceipt в списке).
          projectRegistryRow(
            listRow({
              ...row,
              workerLabel:
                row.kitKey === 'packed'
                  ? row.workerLabel
                  : state.people.find((p) => p.id === row.worker)?.name || row.workerLabel,
              layoutNotices: apartmentLayoutNotices(row, state.templates, person),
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
      const visibleTelemetry = (filtered) => ({
        ...filtered,
        ...liveTelemetry(filtered, filtered.rows, { external: developer }),
      });
      const staff = objectTechnicians(state, objectId);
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
            // v8.12 mayAssignApartmentTemplate / mayAssignWorker / решение инженера по версии.
            template: engineerCapable({ roles: person.roles }),
            worker: workerAssignCapable({ roles: person.roles }),
            versionDecision: engineerCapable({ roles: person.roles }),
            // UC-02 и «Параметры квартиры»: право инженера по всем ролям аккаунта в доступном
            // объекте, а не по основной роли сессии (v8.12 allow('engineer')).
            apartments: engineerCapable({ roles: person.roles }),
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
    async loadDemo(expectedRevision) {
      const { session } = resolve({ objectId: 'o1' });
      if (session.role !== 'tech') throw denied();
      return legacy.loadDemo(expectedRevision);
    },
    async loadPairingDemo(expectedRevision) {
      const { session } = resolve({ objectId: 'o1' });
      if (session.role !== 'tech') throw denied();
      return legacy.loadPairingDemo(expectedRevision);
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
      const { state, request, objectId, person } = resolve(input);
      const obj = state.objects.find((item) => item.id === objectId);
      if (obj?.type !== 'apt') throw missing();
      // Журнал v8.12 пишет имя объекта (O().name), а не подпись реестра. roles — из учётной
      // записи сессии; присланные в теле roles затираются.
      return method({ ...request, roles: [...person.roles], objectLabel: obj.name });
    };
  }
  // UC-06: наладчик и квартира — из сессии; квартира должна принадлежать выбранному объекту.
  // Право — единый доверенный грант наладчика на объекте (как workCommands), а не основная роль
  // навигации: совмещённый РП+наладчик работает на назначенной себе квартире; обычные РП/admin,
  // dev/manager и пользователь без членства в объекте получают FORBIDDEN. Чужую назначенную
  // квартиру блокирует доменная проверка исполнителя (workSessionReason).
  for (const [name, method] of Object.entries(headBinding)) {
    api[name] = async (input = {}) => {
      const { state, request, objectId, person } = resolve(input);
      if (!canWork(person) || !person.objects.includes(objectId)) throw denied();
      if (!state.rows.some((row) => row.id === input.rowId && row.obj === objectId))
        throw missing();
      const trusted = { ...request, role: 'tech' };
      const result = await method(name === 'getHeadBinding' ? { ...trusted, demo: true } : trusted);
      if (name === 'demoCreateServiceHome') await stand.stock(request);
      stand.after(name, request, result);
      return result;
    };
  }
  for (const [name, method] of Object.entries(resident)) {
    api[name] = async (input = {}) => {
      const { request, state, objectId } = resolve(input);
      if (state.objects.find((item) => item.id === objectId)?.type !== 'apt') throw missing();
      return method(request);
    };
  }
  for (const [name, method] of Object.entries(shipments)) {
    api[name] = async (input = {}) => {
      const { session, request, state, objectId } = resolve(input);
      if (state.objects.find((item) => item.id === objectId)?.type !== 'apt') throw missing();
      return method(session, request);
    };
  }
  for (const [name, method] of Object.entries(services)) {
    api[name] = async (input = {}) => {
      const { session, request, state, objectId, person } = resolve(input);
      if (state.objects.find((item) => item.id === objectId)?.type !== 'apt') throw missing();
      return method({ ...session, roles: [...person.roles] }, request);
    };
  }
  for (const [name, method] of Object.entries(legacy)) {
    if (Object.hasOwn(api, name)) continue;
    api[name] = async (input = {}) => {
      const { state, session, request, objectId, person } = resolve(input);
      // Операции интегратора: сторона застройщика (в т. ч. смешанная запись) — отказ.
      if (side(person) === 'developer') throw denied();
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
          person.roles.some((r) => ['rp', 'admin'].includes(r))
        ) {
          if (!input.assigneeId) throw new ApiError(OWNER_REQUIRED, ownerRequiredText);
          if (
            !state.people.some(
              (p) => p.id === input.assigneeId && canWork(p) && p.objects.includes(objectId),
            )
          )
            throw new ApiError(OWNER_REQUIRED, 'Нужен действующий наладчик этого объекта');
          // Первая подготовка от имени РП не создаёт события стенда от имени другого аккаунта.
          return method({ ...request, role: person.roles.includes('admin') ? 'admin' : 'rp' });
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
        stand.after(name, request, result);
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
      if (name === 'demoEmitPairingDevice' && result.outcome === 'bound')
        await stand.sensor(request, result.code);
      return result;
    };
  }
  return Object.freeze(api);
}
