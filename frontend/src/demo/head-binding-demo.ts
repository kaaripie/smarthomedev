// UC-06: демо-композиция привязки Hn — эмулятор адаптера УД, учебные сервисные аккаунты и
// demo*-операции (эмуляция действий УД/мобильного Салют). Только demo-сборка: в HTTP-чанки не входит;
// прикладные правила — api/head-binding.ts (createHeadBindingMethods).
import type { ApiErrorClass, CabinetState, Row, StoreDeps } from '../types/domain.ts';
import type {
  HeadBindingGateway,
  HeadBindingRequest,
  HeadGatewayResult,
  ServiceAccounts,
} from '../api/head-binding.ts';
import {
  createHeadBindingMethods,
  defaultInvalidateFinish,
  defaultResetDependent,
  HEAD_BINDING_TEXT,
  HeadBindingError,
  headBindingReason,
  headPosition,
  kindOf,
  newDeviceId,
  serviceAccount,
  speakerEventReason,
} from '../api/head-binding.ts';

// Сервисные аккаунты демо: как demoSalut() v8.12 (tech → w1, tech2 → w2, rp2 без аккаунта).
export const DEMO_ACCOUNTS: Readonly<ServiceAccounts> = Object.freeze({
  w1: {
    registered: true,
    email: 'tech1@demo.invalid',
    home: { name: 'Сервисный дом · Наладчик 1', hubs: [] },
  },
  w2: {
    registered: true,
    email: 'tech2@demo.invalid',
    home: {
      name: 'Сервисный дом · Наладчик 2 (стенд 2)',
      hubs: [201, 202, 203].map((n) => ({
        model: 'hub',
        name: 'Умный хаб Sber',
        deviceId: `HUB-STAND-${n}`,
        sn: `SN-STHUB-${n}`,
      })),
    },
  },
  rp2: { registered: false, email: '', home: null },
});

// Эмулятор внутреннего адаптера УД для Hn (demo). Сверка с ref/ручки.txt (HoReCa):
// - awaitSpeaker / cancelSpeaker — ожидание колонки по S/N после фразы: ручки НЕТ (неизвестно);
//   кандидат для включения колонки в контур — LinkHeadDevices POST /v2/horeca/device/staros/link
//   {project_id, ext_device_id} («технический аккаунт отеля»), не подтверждён для фразы.
// - returnSpeaker — «вернуть в B2C со сбросом»: кандидат ReturnStarosDevice
//   POST /v2/horeca/device/staros/return {project_id, ext_device_id} («в технический аккаунт
//   (мастер)») — семантика B2C/сброса не подтверждена.
// - transferHub / returnHub — перенос хаба из сервисного дома в B2B и обратно: ручки НЕТ.
// Параметры позволяют тестам моделировать отказ и неизвестный исход.
/** Исход операции эмулятора: статус, 'throw' или функция от входа. */
type HeadOutcome = string | ((input: Record<string, unknown>) => string);

export function createDemoHeadGateway(outcomes: Record<string, HeadOutcome> = {}) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const op =
    (name: string) =>
    async (input: Record<string, unknown>): Promise<HeadGatewayResult> => {
      calls.push([name, input]);
      const value = outcomes[name];
      const status = typeof value === 'function' ? value(input) : value || 'ok';
      if (status === 'throw') throw new Error('gateway');
      return { status };
    };
  return {
    calls,
    awaitSpeaker: op('awaitSpeaker'),
    cancelSpeaker: op('cancelSpeaker'),
    transferHub: op('transferHub'),
    returnSpeaker: op('returnSpeaker'),
    returnHub: op('returnHub'),
  };
}

/** Тело demo*-операций привязки (демопанель); event — подменённое событие УД в тестах. */
type DemoHeadRequest = Partial<HeadBindingRequest> & {
  event?: { deviceId?: string; sn?: string; model?: string };
};

export function createHeadBindingDemoMethods({
  read,
  save,
  ApiError = HeadBindingError,
  now = () => new Date(),
  resetDependent = defaultResetDependent,
  invalidateFinish = defaultInvalidateFinish,
  gateway = createDemoHeadGateway(),
  accounts = DEMO_ACCOUNTS,
}: Omit<StoreDeps, 'ApiError'> & {
  ApiError?: ApiErrorClass;
  now?: () => Date;
  resetDependent?: (row: Row, code: string) => void;
  invalidateFinish?: (row: Row) => void;
  gateway?: HeadBindingGateway;
  accounts?: ServiceAccounts;
}) {
  const base = createHeadBindingMethods({
    read,
    save,
    ApiError,
    gateway,
    accounts,
    now,
    resetDependent,
    invalidateFinish,
  });
  function begin(request: DemoHeadRequest) {
    if (request.role !== 'tech')
      throw new ApiError('FORBIDDEN', 'Рабочее действие доступно только наладчику');
    const state = structuredClone(read());
    if (request.expectedRevision !== state.revision)
      throw new ApiError('CONFLICT', 'Данные изменились. Повторите рабочее действие.');
    const row = state.rows.find((item) => item.id === request.rowId);
    if (!row) throw new ApiError('NOT_FOUND', 'Квартира не найдена');
    const actorId = request.actorId as string;
    const reason = headBindingReason(state, row, actorId);
    if (reason) throw new ApiError('BLOCKED', reason);
    const position = headPosition(state, row, request.code as string);
    if (!position)
      throw new ApiError('VALIDATION', 'Выберите уникальную головную позицию из снимка шаблона');
    if (!Number.isSafeInteger(state.revision + 1))
      throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
    return { state, row, position, actorId };
  }
  function log(state: CabinetState, row: Row, actorId: string, result: string, detail: string) {
    const at = now().toISOString();
    row.headBindingHistory = [
      ...(row.headBindingHistory || []),
      { at, actorId, result, detail, demo: true },
    ];
    state.registryAudit = [
      {
        at,
        role: 'tech',
        text: `Квартира ${row.number} · ${result}${detail ? ` · ${detail}` : ''}`,
      },
      ...(state.registryAudit || []),
    ];
  }
  return {
    // Эмуляция события УД: колонка появилась после фразы (emulateSpeakerBinding v8.12).
    async demoSpeakerPhrase(request: DemoHeadRequest = {}) {
      const { state, row, position, actorId } = begin(request);
      if (kindOf(position) !== 'speaker') throw new ApiError('VALIDATION', 'Позиция не колонка');
      if (row.bound?.[position.code]) throw new ApiError('BLOCKED', 'Позиция уже привязана');
      const flow = row.headBindingFlow?.[position.code];
      if (!flow?.appConfirmed || !flow?.serialConfirmed?.sn)
        throw new ApiError('BLOCKED', 'Сначала подтвердите серийный номер колонки');
      // Событие УД (эмуляция): по умолчанию «правильная» колонка; тест может подать иное событие.
      const event = {
        deviceId: request.event?.deviceId ?? newDeviceId(state, row, position.code),
        sn: request.event?.sn ?? flow.serialConfirmed.sn,
        model: request.event?.model ?? position.model,
      };
      const failure = speakerEventReason(state, row, position, event);
      if (failure) throw new ApiError('VALIDATION', failure);
      state.revision++;
      const { deviceId, sn } = event;
      row.bound = { ...(row.bound || {}), [position.code]: deviceId };
      row.headBindings = {
        ...(row.headBindings || {}),
        [position.code]: {
          status: 'confirmed',
          deviceId,
          sn,
          model: event.model,
          via: 'speaker-phrase',
          by: actorId,
          at: now().toISOString(),
          demo: true,
        },
      };
      log(
        state,
        row,
        actorId,
        HEAD_BINDING_TEXT.logSpeakerBound,
        `${position.code} · S/N ${sn} · ${deviceId}`,
      );
      save(state);
      return { revision: state.revision, deviceId };
    },
    async demoRegisterServiceAccount(request: DemoHeadRequest = {}) {
      const { state, row, position, actorId } = begin(request);
      if (kindOf(position) !== 'hub') throw new ApiError('VALIDATION', 'Позиция не хаб');
      const account = serviceAccount(state, actorId, accounts);
      if (account.registered) throw new ApiError('BLOCKED', 'Рабочий аккаунт уже зарегистрирован');
      state.revision++;
      const email = state.people?.find((p) => p.id === actorId)?.email || '';
      state.headServiceAccounts = {
        ...(state.headServiceAccounts || {}),
        [actorId]: { registered: true, email, home: null },
      };
      log(state, row, actorId, HEAD_BINDING_TEXT.logAccount, email);
      save(state);
      return { revision: state.revision };
    },
    async demoCreateServiceHome(request: DemoHeadRequest = {}) {
      const { state, row, position, actorId } = begin(request);
      if (kindOf(position) !== 'hub') throw new ApiError('VALIDATION', 'Позиция не хаб');
      const account = serviceAccount(state, actorId, accounts);
      if (!account.registered)
        throw new ApiError('BLOCKED', 'Сначала зарегистрируйте рабочий аккаунт');
      if (account.home) throw new ApiError('BLOCKED', 'Сервисный дом уже создан');
      state.revision++;
      const person = state.people?.find((p) => p.id === actorId);
      const name = person?.name || actorId;
      account.home = { name: `Сервисный дом · ${name.split(' ')[1] || name}`, hubs: [] };
      state.headServiceAccounts = {
        ...(state.headServiceAccounts || {}),
        [actorId]: account,
      };
      log(state, row, actorId, HEAD_BINDING_TEXT.logHome, account.home.name);
      save(state);
      return { revision: state.revision };
    },
    // Эмуляция: хаб добавлен в сервисный дом через мобильное приложение (flowHeadEmulate v8.12).
    async demoAddServiceHub(request: DemoHeadRequest = {}) {
      const { state, row, position, actorId } = begin(request);
      if (kindOf(position) !== 'hub') throw new ApiError('VALIDATION', 'Позиция не хаб');
      if (row.bound?.[position.code]) throw new ApiError('BLOCKED', 'Позиция уже привязана');
      const account = serviceAccount(state, actorId, accounts);
      if (!account.registered || !account.home)
        throw new ApiError('BLOCKED', HEAD_BINDING_TEXT.needAccount);
      state.revision++;
      const deviceId = newDeviceId(state, row, position.code);
      account.home.hubs = [
        ...(account.home.hubs || []),
        {
          model: position.model,
          name: position.name || 'Сбер Хаб',
          deviceId,
          sn: `SN-${deviceId}`,
        },
      ];
      state.headServiceAccounts = {
        ...(state.headServiceAccounts || {}),
        [actorId]: account,
      };
      log(state, row, actorId, HEAD_BINDING_TEXT.logHubFound, deviceId);
      save(state);
      return { revision: state.revision, deviceId };
    },
    ...base,
  };
}
