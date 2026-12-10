// UC-07/UC-08: демо-композиция этапа «Устройства» — эмулятор адаптера УД, учебный комплект и
// demo*-операции (эмуляция событий приборов). Только demo-сборка: в HTTP-чанки не входит;
// прикладные правила — api/device-pairing.mjs и api/device-checks.mjs.
import {
  assertPairingGateway,
  bump,
  createDevicePairingMethods,
  DevicePairingError,
  devicePairingReason,
  devicePositions,
  ingestPairingEvent,
  note,
  pairingSession,
  PAIRING_TEXT,
} from '../api/device-pairing.mjs';
import { CHECK_TEXT, createDeviceCheckMethods, ingestDeviceEvent } from '../api/device-checks.mjs';
import { migrateRegistryState } from '../api/registry-state.mjs';
import { storeKitState } from '../api/kit-lifecycle.mjs';
import { headStageDemoState } from './head-stage-api.mjs';
import { freshCabinetState } from './initial-state.mjs';

const text = (value) => typeof value === 'string' && Boolean(value.trim());

// Демо-операции эмулятора УД: вызываются только из демопанели, в HTTP-режиме недоступны.
export function createDevicePairingDemoMethods({ read, save, ApiError = DevicePairingError }) {
  let counter = 0;
  return {
    async demoEmitPairingDevice({ rowId, code, model, expectedRevision } = {}) {
      const state = read();
      if (expectedRevision !== state.revision) throw new ApiError('CONFLICT', 'Данные изменились');
      const row = state.rows.find((item) => item.id === rowId);
      const session = row && pairingSession(state, row);
      if (!session?.active || session.rowId !== row.id) {
        throw new ApiError('BLOCKED', 'Поиск не запущен');
      }
      const p = devicePositions(row, state.templates).find((item) => item.code === code);
      const emitModel = model || p?.model;
      const suffix = `${state.revision}-${++counter}`;
      bump(state, ApiError);
      const result = ingestPairingEvent(state, {
        sessionId: session.id,
        headDeviceId: session.headDeviceId,
        deviceId: `DEV-${row.number}-${code || 'X'}-${suffix}`,
        model: emitModel,
        sn: `SN-DEV-${row.number}-${code || 'X'}-${suffix}`,
      });
      save(state);
      return { revision: state.revision, ...result };
    },
    async demoDeliverPairingEvent(event = {}) {
      const state = read();
      bump(state, ApiError);
      const result = ingestPairingEvent(state, event);
      save(state);
      return { revision: state.revision, ...result };
    },
    async demoAddExtraDevice({ rowId, actorId, expectedRevision } = {}) {
      const state = read();
      if (expectedRevision !== state.revision) throw new ApiError('CONFLICT', 'Данные изменились');
      const row = state.rows.find((item) => item.id === rowId);
      const reason = devicePairingReason(state, row, actorId);
      if (reason) throw new ApiError('BLOCKED', reason);
      bump(state, ApiError);
      const id = `DEMO-EXTRA-${state.revision}`;
      row.pairingExtras = [
        ...(row.pairingExtras || []),
        {
          deviceId: id,
          model: '',
          name: PAIRING_TEXT.extraName,
          head: '',
          at: new Date().toISOString(),
        },
      ];
      note(state, row, actorId, PAIRING_TEXT.extraAdded, id);
      save(state);
      return { revision: state.revision, deviceId: id };
    },
  };
}

// Эмулятор внутреннего адаптера УД для поиска. Реальных ручек старта/остановки zigbee-поиска
// на головном устройстве в ручки.txt нет; DELETE /v2/horeca/device/{device_id} — кандидат
// для «Заменить устройство», не подтверждён. Параметры позволяют тестам моделировать сбои.
export function createDemoPairingGateway({
  cancel = 'cancelled',
  start = 'started',
  detach = 'detached',
  settings = 'applied',
  command = 'sent',
  settingsDelay = 0,
} = {}) {
  const calls = [];
  const answer = (value, input) => (typeof value === 'function' ? value(input) : value);
  return {
    calls,
    async startSearch(input) {
      calls.push(['start', input]);
      return { status: typeof start === 'function' ? start(input) : start };
    },
    async cancelSearch(input) {
      calls.push(['cancel', input]);
      return { status: typeof cancel === 'function' ? cancel(input) : cancel };
    },
    async detachDevice(input) {
      calls.push(['detach', input]);
      return { status: typeof detach === 'function' ? detach(input) : detach };
    },
    // UC-08: применение настроек и команды прибору. Ручек в ручки.txt нет — эмуляция.
    async applySettings(input) {
      calls.push(['settings', input]);
      if (settingsDelay) await new Promise((resolve) => setTimeout(resolve, settingsDelay));
      return { status: answer(settings, input) };
    },
    async sendCommand(input) {
      calls.push(['command', input]);
      return { status: answer(command, input) };
    },
  };
}

const DEMO_ROOMS = [
  { id: 'r1', name: 'Кухня' },
  { id: 'r2', name: 'Санузел' },
];

// Настройки учебного шаблона прототипа v8.12 (Основной свет / Свет у окна).
const DEMO_SWITCH_PARAMS = Object.freeze({
  powerRestore: 'on_if_was_on',
  load: 'light',
  lightType: 'main',
  lightMode: 'anti_flicker',
  indicatorColor: 'white',
  indicatorBrightness: 100,
});
const DEMO_APPLY = Object.freeze({
  load: true,
  lightType: true,
  lightMode: true,
  indicatorColor: true,
});

function devicesKit(row, number) {
  row.phase = 'devices';
  row.started = true;
  row.paused = false;
  row.snapshot.rooms = DEMO_ROOMS;
  row.snapshot.positions = [
    {
      code: 'H1',
      type: 'head-speaker',
      model: 'speaker',
      name: 'Колонка SberBoom Home',
      room: 'r1',
    },
    {
      code: 'S1',
      type: 'S',
      model: 'SBDV-00200-white',
      name: 'Основной свет',
      parent: 'H1',
      room: 'r1',
      params: { ...DEMO_SWITCH_PARAMS },
      apply: {},
      channels: [
        {
          index: 1,
          name: 'Основной свет',
          room: 'r1',
          settings: { ...DEMO_SWITCH_PARAMS },
          apply: { ...DEMO_APPLY },
        },
        {
          index: 2,
          name: 'Дополнительный свет',
          room: 'r1',
          settings: { ...DEMO_SWITCH_PARAMS },
          apply: { ...DEMO_APPLY },
        },
      ],
    },
    {
      code: 'S2',
      type: 'S',
      model: 'SBDV-00197-white',
      name: 'Свет у окна',
      parent: 'H1',
      room: 'r1',
      params: { ...DEMO_SWITCH_PARAMS },
      apply: { ...DEMO_APPLY },
    },
    { code: 'H2', type: 'head-hub', model: 'hub', name: 'Умный хаб Sber', room: 'r2' },
    {
      code: 'Ws1',
      type: 'Ws',
      model: 'SBDV-00154',
      name: 'Датчик протечки',
      parent: 'H2',
      room: 'r2',
      params: {},
      apply: {},
    },
  ];
  row.snapshot.headCheckPlan = {
    schema: 1,
    scope: 'demo-v1',
    checks: ['H1', 'H2'].map((code) => ({
      id: `${code}-response`,
      code,
      title: 'Реакция головного устройства',
      instruction: 'Учебный сценарий: проверка выполнена на этапе головных устройств.',
      expected: `Реагирует выбранный экземпляр ${code}.`,
    })),
  };
  row.bound = { H1: `demo-head-${number}`, H2: `demo-hub-${number}` };
  row.headBindings = {
    H1: {
      status: 'confirmed',
      deviceId: `demo-head-${number}`,
      sn: `SN-SPK-${number}`,
      model: 'speaker',
    },
    H2: {
      status: 'confirmed',
      deviceId: `demo-hub-${number}`,
      sn: `SN-STHUB-${number}`,
      model: 'hub',
    },
  };
  row.headStageHistory = [
    {
      from: 'heads',
      to: 'devices',
      actorId: row.worker,
      at: '2026-12-08T09:00:00.000Z',
      revision: 0,
    },
  ];
}

// Учебный комплект UC-07: квартира 201 (Наладчик 1) на этапе «Устройства» с H1 и H2;
// квартира 202 (Наладчик 2) того же объекта с уже запущенным поиском на своей H1 —
// демонстрирует правило «один активный поиск на объект».
export function devicePairingDemoState(revision) {
  const state = headStageDemoState(revision);
  const own = state.rows.find((item) => item.id === 'a3');
  devicesKit(own, '201');
  const other = state.rows.find((item) => item.id === 'a4');
  other.snapshot = structuredClone(own.snapshot);
  other.tpl = own.tpl;
  other.version = own.version;
  devicesKit(other, '202');
  state.pairingSearches = {
    [own.obj]: {
      id: `pairing:a4:H1:${revision}`,
      obj: own.obj,
      rowId: 'a4',
      head: 'H1',
      headDeviceId: other.bound.H1,
      targetCode: 'S1',
      actorId: other.worker,
      active: true,
      startedAt: new Date().toISOString(),
    },
  };
  other.pairingHistory = [
    {
      text: PAIRING_TEXT.started,
      detail: 'H1',
      actorId: other.worker,
      at: '2026-12-08T09:05:00.000Z',
      revision,
    },
  ];
  return state;
}

export function createDeviceCheckDemoMethods({ read, save, ApiError }) {
  return {
    // Эмуляция события прибора (flowIncomingEvents прототипа). В HTTP-режиме недоступна.
    async demoDeviceEvent({ rowId, code, channel, expectedRevision } = {}) {
      const state = read();
      if (expectedRevision !== state.revision) throw new ApiError('CONFLICT', 'Данные изменились');
      const row = state.rows.find((item) => item.id === rowId);
      const deviceId = row?.bound?.[code];
      if (!text(deviceId)) throw new ApiError('BLOCKED', CHECK_TEXT.bindFirst);
      const result = ingestDeviceEvent(state, { deviceId, channel });
      if (result.outcome !== 'accepted') throw new ApiError('BLOCKED', 'Событие не принято');
      if (!Number.isSafeInteger(state.revision + 1))
        throw new ApiError('VALIDATION', 'Лимит ревизий');
      state.revision++;
      save(state);
      return { revision: state.revision, rowId, outcome: result.outcome };
    },
  };
}

const KEY = 'smarthome-sdds-registry-v1';

// Хранилище состояния ЛК в демо-режиме (localStorage). Только чтение/запись снимка.
export function pairingStorage(storage) {
  function read() {
    let raw;
    try {
      raw = storage.getItem(KEY);
    } catch {
      throw new DevicePairingError('STORAGE', 'Хранилище браузера недоступно');
    }
    try {
      return raw ? migrateRegistryState(JSON.parse(raw)) : freshCabinetState();
    } catch {
      throw new DevicePairingError('CORRUPT', 'Повреждены демоданные');
    }
  }
  function save(state, options) {
    try {
      storeKitState(storage, KEY, state, options);
    } catch (error) {
      if (error.code === 'INVALID_KIT_STATUS')
        throw new DevicePairingError('BLOCKED', error.message);
      throw new DevicePairingError('STORAGE', 'Изменения не сохранены');
    }
  }
  return { read, save };
}

// Бизнес-API UC-07/UC-08 без demo*-операций. Адаптер УД обязателен (fail closed):
// демо-адаптер подставляет только demo-композиция (demo/device-pairing-demo.mjs).
export function createDevicePairingApi(
  storage,
  gateway,
  { invalidateFinish, operationTimeout, trackBackground } = {},
) {
  assertPairingGateway(gateway);
  const { read, save } = pairingStorage(storage);
  return {
    ...createDevicePairingMethods({ read, save, gateway, invalidateFinish }),
    ...createDeviceCheckMethods({
      read,
      save,
      gateway,
      operationTimeout,
      trackBackground,
      ApiError: DevicePairingError,
    }),
  };
}

// Демо-API этапа: бизнес-методы + demo*-операции + учебный комплект + settle для тестов.
export function createDemoDevicePairingApi(
  storage,
  gateway = createDemoPairingGateway(),
  { invalidateFinish, operationTimeout } = {},
) {
  const { read, save } = pairingStorage(storage);
  const pending = new Map();
  const trackBackground = (id, settle) => {
    pending.set(id, settle);
    settle.finally(() => pending.delete(id));
  };
  return {
    ...createDevicePairingApi(storage, gateway, {
      invalidateFinish,
      operationTimeout,
      trackBackground,
    }),
    ...createDevicePairingDemoMethods({ read, save }),
    ...createDeviceCheckDemoMethods({ read, save, ApiError: DevicePairingError }),
    async loadPairingDemo(expectedRevision) {
      const previous = read();
      if (previous.revision !== expectedRevision) {
        throw new DevicePairingError('CONFLICT', 'Данные изменились');
      }
      if (!Number.isSafeInteger(previous.revision + 1)) {
        throw new DevicePairingError('VALIDATION', 'Лимит ревизий');
      }
      save(devicePairingDemoState(previous.revision + 1), { replace: true });
    },
    // Только для тестов эмулятора: дождаться ответов адаптера по начатым операциям.
    async settleDeviceOperations() {
      await Promise.all([...pending.values()]);
    },
  };
}
