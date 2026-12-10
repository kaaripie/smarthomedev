import { unpackStoredKitState } from './kit-lifecycle.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { finishFlowAdapter } from './device-pairing.mjs';
import {
  createDemoDevicePairingApi,
  createDemoPairingGateway,
  devicePairingDemoState,
} from '../demo/device-pairing-demo.mjs';
import { createWorkSessionMethods } from './work-session.mjs';
import { DEVICE_OPERATION_WAIT } from './pairing-pause.mjs';
import {
  CHECK_TEXT,
  OPERATION_TEXT,
  positionDone,
  deviceCheckView,
  deviceStageBlockers,
  deviceStageView,
  ingestDeviceEvent,
} from './device-checks.mjs';
import { devicePositions, pairingSession } from './device-pairing.mjs';
import { publicSettingsDebts } from './device-checks.mjs';
import { createDemoApi } from './demo.mjs';

const KEY = 'smarthome-sdds-registry-v1';

function memory(state) {
  const data = new Map([[KEY, JSON.stringify(state)]]);
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    dump: () => unpackStoredKitState(JSON.parse(data.get(KEY))),
    put: (value) => data.set(KEY, JSON.stringify(value)),
  };
}

function setup(options, apiOptions) {
  const storage = memory(devicePairingDemoState(5));
  const gateway = createDemoPairingGateway(options);
  const api = createDemoDevicePairingApi(storage, gateway, apiOptions);
  const rev = () => storage.dump().revision;
  const row = () => storage.dump().rows.find((item) => item.id === 'a3');
  const base = { role: 'tech', actorId: 'w1', rowId: 'a3' };
  const call = (name, input = {}) => api[name]({ ...base, ...input, expectedRevision: rev() });
  const view = (code) => {
    const state = storage.dump();
    const r = state.rows.find((item) => item.id === 'a3');
    const p = devicePositions(r, state.templates).find((item) => item.code === code);
    return deviceCheckView(state, r, 'w1', p);
  };
  async function bind(code) {
    await call('startDevicePairing', { code });
    await api.demoEmitPairingDevice({ rowId: 'a3', code, expectedRevision: rev() });
  }
  const event = (code, channel) =>
    api.demoDeviceEvent({ rowId: 'a3', code, channel, expectedRevision: rev() });
  async function apply(code) {
    const result = await call('applyDeviceSettings', { code });
    await api.settleDeviceOperations();
    return result;
  }
  return { storage, gateway, api, rev, row, base, call, view, bind, event, apply };
}

async function finishSingleSwitch(t, code) {
  await t.apply(code);
  await t.call('sendDeviceCommand', { code, command: 'on' });
  await t.call('setDeviceCheck', { code, kind: 'functional', value: true });
  await t.call('recordDeviceLabelPrint', { code });
  for (const kind of ['printok', 'device', 'slot']) {
    await t.call('setDeviceCheck', { code, kind, value: true });
  }
}

async function finishTwoChannels(t) {
  if (!t.view('S1').settings.done) await t.apply('S1');
  for (const channel of [1, 2]) {
    await t.call('sendDeviceCommand', { code: 'S1', channel, command: 'on' });
    await t.call('sendDeviceCommand', { code: 'S1', channel, command: 'off' });
    await t.call('setDeviceCheck', { code: 'S1', channel, kind: 'commands', value: true });
    await t.call('setDeviceCheck', { code: 'S1', channel, kind: 'event', value: true });
    if (channel === 1) await t.call('recordDeviceLabelPrint', { code: 'S1' });
  }
  for (const kind of ['printok', 'device', 'slot']) {
    await t.call('setDeviceCheck', { code: 'S1', kind, value: true });
  }
}

test('settings: listed from template, applied through the УД adapter, stale on change', async () => {
  const t = setup();
  await t.bind('S2');
  const before = t.view('S2');
  assert.equal(before.settings.required, true);
  assert.deepEqual(
    before.settings.list[0].values.map((v) => v.name),
    ['Что подключено', 'Тип света', 'Режим работы света', 'Цвет индикатора'],
  );
  assert.equal(before.canCommand, false, 'команды недоступны до применения настроек');
  await assert.rejects(
    t.call('sendDeviceCommand', { code: 'S2', command: 'on' }),
    /Сначала примените настройки/,
  );
  await t.apply('S2');
  assert.equal(t.gateway.calls.at(-1)[0], 'settings');
  assert.equal(t.view('S2').settings.done, true);
  assert.ok(t.row().pairingHistory.some((h) => h.text === 'Настройки применены к устройству'));
  await assert.rejects(t.call('applyDeviceSettings', { code: 'S2' }), /уже применены/);

  // Новая версия шаблона меняет значение: применение снова требуется.
  const state = t.storage.dump();
  const row = state.rows.find((r) => r.id === 'a3');
  row.snapshot.positions.find((p) => p.code === 'S2').params.indicatorColor = 'blue';
  t.storage.put(state);
  assert.equal(t.view('S2').settings.stale, true);
  assert.equal(t.view('S2').settings.canApply, true);
  assert.equal(CHECK_TEXT.staleSettings.includes('примените их повторно'), true);
});

function deferred(t) {
  const waits = [];
  t.gateway.applySettings = (input) => {
    t.gateway.calls.push(['settings', input]);
    return new Promise((resolve) => waits.push(resolve));
  };
  return {
    answer: async (status) => {
      waits.shift()({ status });
      await t.api.settleDeviceOperations();
    },
  };
}

function workSession(t) {
  const api = createWorkSessionMethods({
    read: () => t.storage.dump(),
    save: (state) => t.storage.put(state),
    ApiError: class extends Error {
      constructor(code, message) {
        super(message);
        this.code = code;
      }
    },
  });
  return (action) =>
    api.changeWorkSession({
      ...t.base,
      action,
      pauseReason: 'Пауза стенда',
      expectedRevision: t.rev(),
    });
}

test('a second session cannot pause or replace a worker during a real device check', async () => {
  const t = setup();
  await t.bind('S2');
  await t.apply('S2');
  let finish;
  t.gateway.sendCommand = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const sending = t.call('sendDeviceCommand', { code: 'S2', command: 'on' });
  try {
    assert.ok(t.row().checkInProgress);
    await assert.rejects(workSession(t)('pause'), /Дождитесь завершения поиска или операции/);
    const preview = await createDemoApi(t.storage).previewAssignment({
      role: 'rp',
      kind: 'worker',
      ids: ['a3'],
    });
    assert.equal(preview.items[0].reason, 'Дождитесь завершения поиска или операции');
  } finally {
    finish({ status: 'sent' });
    await sending;
  }
  assert.equal(t.row().checkInProgress, undefined);
  await workSession(t)('pause');
});

test('settings run as a server operation: running blocks commands of this apartment only', async () => {
  const t = setup();
  await t.bind('S2');
  const gate = deferred(t);
  const started = await t.call('applyDeviceSettings', { code: 'S2' });
  assert.equal(started.operation.status, 'running');
  assert.equal(t.row().deviceOperation.status, 'running');
  const view = t.view('S2');
  assert.equal(view.operation.status, 'running');
  assert.equal(view.operation.text, OPERATION_TEXT.running);
  assert.equal(view.settings.canApply, false);
  for (const [name, input] of [
    ['applyDeviceSettings', { code: 'S2' }],
    ['sendDeviceCommand', { code: 'S2', command: 'on' }],
    ['setDeviceCheck', { code: 'S2', kind: 'functional', value: true }],
    ['recordDeviceLabelPrint', { code: 'S2' }],
    ['rejectPairedDevice', { code: 'S2' }],
  ]) {
    await assert.rejects(t.call(name, input), (e) => {
      assert.equal(e.code, 'BLOCKED', name);
      assert.equal(e.message, DEVICE_OPERATION_WAIT, name);
      return true;
    });
  }
  const poll = await t.api.getDeviceOperation({
    ...t.base,
    operationId: started.operation.operationId,
  });
  assert.equal(poll.status, 'running');
  await assert.rejects(
    t.api.getDeviceOperation({ ...t.base, actorId: 'w2', operationId: poll.operationId }),
    (e) => e.code === 'FORBIDDEN',
  );
  const other = await t.api.getDeviceOperation({ ...t.base, operationId: 'settings-old' });
  assert.equal(other.status, 'superseded');

  await gate.answer('applied');
  assert.equal(t.row().deviceOperation.status, 'applied');
  assert.equal(t.view('S2').settings.done, true);
  assert.equal(t.view('S2').operation, null);
  assert.ok(t.row().pairingHistory.some((h) => h.text === 'Применение настроек начато'));
});

test('running settings block voluntary pause; forced access pause still discards the late answer', async () => {
  const t = setup();
  await t.bind('S2');
  const gate = deferred(t);
  const change = workSession(t);
  const { operation } = await t.call('applyDeviceSettings', { code: 'S2' });
  await assert.rejects(change('pause'), /Дождитесь завершения поиска или операции/);
  const forced = t.storage.dump();
  forced.rows.find((r) => r.id === 'a3').paused = true;
  t.storage.put(forced);
  await assert.rejects(change('resume'), /Дождитесь завершения поиска или операции/);
  const calls = t.gateway.calls.length;

  await gate.answer('applied');
  assert.equal(t.row().deviceOperation.status, 'interrupted');
  assert.equal(t.row().deviceSettingsApplied, undefined, 'ответ после паузы не засчитан');
  assert.equal(t.gateway.calls.length, calls, 'после паузы устройству ничего не отправлено');
  const late = await t.api.getDeviceOperation({ ...t.base, operationId: operation.operationId });
  assert.equal(late.status, 'interrupted');

  await change('resume');
  assert.equal(t.view('S2').operation.text, OPERATION_TEXT.interrupted);
  assert.equal(t.view('S2').settings.canApply, true);
  gate.answer = null;
  t.gateway.applySettings = async (input) => {
    t.gateway.calls.push(['settings', input]);
    return { status: 'applied' };
  };
  await t.apply('S2');
  assert.equal(t.view('S2').settings.done, true);
});

test('unknown and lost settings outcome: polling never unblocks it as applied', async () => {
  const t = setup({ settings: 'unknown' });
  await t.bind('S2');
  await t.apply('S2');
  assert.equal(t.row().deviceOperation.status, 'unknown');
  assert.equal(t.row().deviceSettingsApplied, undefined);
  assert.equal(t.view('S2').operation.text, OPERATION_TEXT.unknown);
  assert.doesNotMatch(
    OPERATION_TEXT.unknown,
    /примените/i,
    'повтор при неизвестном исходе не рекомендуется',
  );
  assert.equal(positionDone(t.storage.dump(), t.row(), 'S2'), false);
  await assert.rejects(
    t.call('sendDeviceCommand', { code: 'S2', command: 'on' }),
    /Сначала примените настройки/,
  );

  // Ответа адаптера нет до срока: сервер сам фиксирует unknown; поздний ответ не «воскрешает».
  const lost = setup(undefined, { operationTimeout: -1 });
  await lost.bind('S2');
  const gate = deferred(lost);
  const { operation } = await lost.call('applyDeviceSettings', { code: 'S2' });
  // Новый экземпляр API (перезагрузка страницы) видит ту же операцию на сервере.
  const reloaded = createDemoDevicePairingApi(lost.storage, createDemoPairingGateway(), {
    operationTimeout: -1,
  });
  const poll = await reloaded.getDeviceOperation({
    ...lost.base,
    operationId: operation.operationId,
  });
  assert.equal(poll.status, 'unknown');
  await gate.answer('applied');
  assert.equal(lost.row().deviceOperation.status, 'unknown');
  assert.equal(lost.row().deviceSettingsApplied, undefined);
});

const settingsCalls = (t) => t.gateway.calls.filter(([kind]) => kind === 'settings').length;

test('unknown outcome is a per-position debt: no second settings call to УД, other positions do not clear it', async () => {
  const outcomes = { S2: 'unknown', S1: 'applied' };
  const t = setup({ settings: (input) => outcomes[input.code] });
  await t.bind('S2');
  await t.bind('S1');
  await t.apply('S2');
  assert.equal(settingsCalls(t), 1);
  const debtX = t.storage.dump().deviceSettingsUnknown[t.row().bound.S2];
  assert.equal(debtX.code, 'S2');
  assert.equal(debtX.rowId, 'a3');
  const view = t.view('S2');
  assert.equal(view.settings.unresolved, true);
  assert.equal(view.settings.canApply, false);
  assert.equal(view.operation.status, 'unknown');
  // Тот же исполнитель, та же позиция и привязка: повтор отклонён до отправки в УД.
  await assert.rejects(t.call('applyDeviceSettings', { code: 'S2' }), (e) => {
    assert.equal(e.code, 'OUTCOME_UNRESOLVED');
    assert.equal(e.message, OPERATION_TEXT.unknown);
    return true;
  });
  assert.equal(settingsCalls(t), 1, 'повторной отправки в УД нет');
  // Операция другой позиции заменяет deviceOperation, но не стирает долг S2.
  await t.apply('S1');
  assert.equal(t.row().deviceOperation.code, 'S1');
  assert.equal(settingsCalls(t), 2);
  assert.equal(t.view('S2').settings.unresolved, true);
  assert.equal(t.view('S2').operation.text, OPERATION_TEXT.unknown);
  await assert.rejects(
    t.call('applyDeviceSettings', { code: 'S2' }),
    /повторное применение заблокировано/,
  );
  assert.equal(settingsCalls(t), 2);
  assert.equal(positionDone(t.storage.dump(), t.row(), 'S2'), false);
  // Неподтверждённый ответ после паузы тоже долг, а не «прервано».
  const paused = setup({ settings: 'unknown' });
  await paused.bind('S2');
  const gate = deferred(paused);
  await paused.call('applyDeviceSettings', { code: 'S2' });
  await assert.rejects(workSession(paused)('pause'), /Дождитесь завершения поиска или операции/);
  await gate.answer('timeout');
  await workSession(paused)('pause');
  assert.equal(paused.row().deviceOperation.status, 'unknown');
  assert.equal(paused.view('S2').settings.unresolved, true);
});

async function deliverDevice(t, code, deviceId, model) {
  await t.call('startDevicePairing', { code });
  const state = t.storage.dump();
  const session = pairingSession(
    state,
    state.rows.find((r) => r.id === 'a3'),
  );
  await t.api.demoDeliverPairingEvent({
    sessionId: session.id,
    headDeviceId: session.headDeviceId,
    deviceId,
    model,
    sn: 'SN-' + deviceId,
  });
}

test('debt follows the physical device: A unknown → B unknown in the same slot → A back stays blocked', async () => {
  const outcomes = [];
  const t = setup({ settings: () => outcomes.shift() || 'applied' });
  await t.bind('S2');
  const a = t.row().bound.S2;
  const model = t.row().deviceBindings.S2.model;
  outcomes.push('unknown');
  await t.apply('S2');
  // Замена экземпляра: другой проверенный прибор может работать.
  await t.call('rejectPairedDevice', { code: 'S2' });
  await t.bind('S2');
  const b = t.row().bound.S2;
  assert.notEqual(b, a);
  assert.equal(t.view('S2').settings.unresolved, false, 'новый экземпляр без долга');
  outcomes.push('unknown');
  await t.apply('S2');
  assert.equal(settingsCalls(t), 2);
  const debts = t.storage.dump().deviceSettingsUnknown;
  assert.deepEqual(Object.keys(debts).sort(), [a, b].sort(), 'долг A не перезаписан долгом B');
  // Возврат A в тот же слот: долг на месте, повтора в УД нет.
  await t.call('rejectPairedDevice', { code: 'S2' });
  await deliverDevice(t, 'S2', a, model);
  assert.equal(t.row().bound.S2, a);
  const back = t.view('S2');
  assert.equal(back.settings.unresolved, true);
  assert.equal(back.settings.canApply, false);
  assert.equal(back.operation.status, 'unknown');
  assert.equal(back.operation.text, OPERATION_TEXT.unknown);
  await assert.rejects(
    t.call('applyDeviceSettings', { code: 'S2' }),
    /OUTCOME_UNRESOLVED|заблокировано/,
  );
  assert.equal(settingsCalls(t), 2, 'повторной отправки в УД нет');
  assert.equal(positionDone(t.storage.dump(), t.row(), 'S2'), false);
  // Перезагрузка: новый экземпляр API поверх того же хранилища.
  const reloaded = createDemoDevicePairingApi(t.storage, t.gateway);
  await assert.rejects(
    reloaded.applyDeviceSettings({ ...t.base, code: 'S2', expectedRevision: t.rev() }),
    /заблокировано/,
  );
  assert.equal(settingsCalls(t), 2);
  assert.equal(t.view('S2').settings.unresolved, true);
  // Проекция реестра (то, что видит UI после reload) несёт долг текущей привязки.
  const registry = await createDemoApi(t.storage).getRegistry();
  assert.equal(registry.settingsDebts.a3.S2.deviceId, a);
  assert.equal(registry.deviceSettingsUnknown, undefined, 'служебный словарь не публикуется');
  const r = registry.rows.find((item) => item.id === 'a3');
  const p = devicePositions(r, registry.templates).find((item) => item.code === 'S2');
  assert.equal(deviceCheckView(registry, r, 'w1', p).settings.unresolved, true);
});

test('debt follows the physical device into another slot and survives reload', async () => {
  const t = setup({ settings: () => 'unknown' });
  await t.bind('S2');
  await t.bind('S1');
  const a = t.row().bound.S2;
  await t.apply('S2');
  // Прибор A оказался в другом слоте (шаблон с двумя слотами одной модели).
  const state = t.storage.dump();
  const row = state.rows.find((item) => item.id === 'a3');
  const s1 = row.bound.S1;
  row.bound.S1 = a;
  row.bound.S2 = s1;
  t.storage.put(state);
  assert.equal(t.view('S1').settings.unresolved, true, 'долг A виден в новом слоте');
  assert.equal(
    t.view('S2').settings.unresolved,
    false,
    'чистый прибор в старом слоте не блокирован',
  );
  const calls = settingsCalls(t);
  await assert.rejects(t.call('applyDeviceSettings', { code: 'S1' }), /заблокировано/);
  assert.equal(settingsCalls(t), calls);
  assert.deepEqual(Object.keys(publicSettingsDebts(t.storage.dump())), ['a3']);
  assert.equal(publicSettingsDebts(t.storage.dump()).a3.S1.deviceId, a);
  // Запись прежнего формата (по слоту) тоже находится по deviceId в любом слоте.
  const legacy = t.storage.dump();
  const lrow = legacy.rows.find((item) => item.id === 'a3');
  lrow.deviceSettingsUnknown = { S2: { ...legacy.deviceSettingsUnknown[a], deviceId: a } };
  delete legacy.deviceSettingsUnknown;
  t.storage.put(legacy);
  assert.equal(t.view('S1').settings.unresolved, true, 'legacy fail-closed');
  const reloaded = createDemoDevicePairingApi(t.storage, t.gateway);
  await assert.rejects(
    reloaded.applyDeviceSettings({ ...t.base, code: 'S1', expectedRevision: t.rev() }),
    /заблокировано/,
  );
  assert.equal(settingsCalls(t), calls);
});

test('passive refresh of an unknown outcome neither calls УД nor changes data', async () => {
  const t = setup({ settings: 'unknown' });
  await t.bind('S2');
  const { operation } = await t.apply('S2');
  const before = JSON.stringify(t.storage.dump());
  const calls = t.gateway.calls.length;
  for (let i = 0; i < 3; i++) {
    const poll = await t.api.getDeviceOperation({ ...t.base, operationId: operation.operationId });
    assert.equal(poll.status, 'unknown');
    t.view('S2');
  }
  assert.equal(t.gateway.calls.length, calls, 'опрос не обращается к УД');
  assert.equal(JSON.stringify(t.storage.dump()), before, 'опрос не меняет данные и ревизию');
  assert.equal(t.view('S2').settings.unresolved, true);
});

test('single switch: order of checks, cascades and automatic completion', async () => {
  const t = setup();
  await t.bind('S2');
  await t.apply('S2');
  await assert.rejects(
    t.call('setDeviceCheck', { code: 'S2', kind: 'functional', value: true }),
    /событие/,
  );
  await assert.rejects(t.call('recordDeviceLabelPrint', { code: 'S2' }), /проверку устройства/);
  await t.call('sendDeviceCommand', { code: 'S2', command: 'on' });
  assert.equal(t.view('S2').fresh.detail, 'Включено');
  await t.call('setDeviceCheck', { code: 'S2', kind: 'functional', value: true });
  await assert.rejects(
    t.call('setDeviceCheck', { code: 'S2', kind: 'printok', value: true }),
    /напечатайте/,
  );
  await t.call('recordDeviceLabelPrint', { code: 'S2' });
  await assert.rejects(
    t.call('setDeviceCheck', { code: 'S2', kind: 'device', value: true }),
    /напечатаны/,
  );
  await t.call('setDeviceCheck', { code: 'S2', kind: 'printok', value: true });
  await t.call('setDeviceCheck', { code: 'S2', kind: 'device', value: true });
  // Снятие «Проверено» сбрасывает маркировку.
  await t.call('setDeviceCheck', { code: 'S2', kind: 'functional', value: false });
  const reset = t.view('S2').labels;
  assert.deepEqual([reset.print, reset.printok, reset.device], [false, false, false]);

  await t.call('setDeviceCheck', { code: 'S2', kind: 'functional', value: true });
  await t.call('recordDeviceLabelPrint', { code: 'S2' });
  for (const kind of ['printok', 'device', 'slot']) {
    await t.call('setDeviceCheck', { code: 'S2', kind, value: true });
  }
  assert.equal(t.view('S2').done, true);
  assert.equal(finishFlowAdapter.positionDone(t.storage.dump(), t.row(), 'S2'), true);
  assert.ok(t.row().pairingHistory.some((h) => h.text === 'Позиция завершена автоматически'));
  await assert.rejects(
    t.call('setDeviceCheck', { code: 'S2', kind: 'slot', value: false }),
    /Позиция уже завершена/,
  );
  assert.equal(t.row().phase, 'devices', 'этап не завершён, пока остались позиции');
});

test('two-channel switch: per-channel checks, one shared pair of labels, failure and retry', async () => {
  const t = setup();
  await t.bind('S1');
  const v = t.view('S1');
  assert.equal(v.multi, true);
  assert.deepEqual(
    v.channels.map((ch) => [ch.name, ch.label]),
    [
      ['Основной свет', 'Левая клавиша'],
      ['Дополнительный свет', 'Правая клавиша'],
    ],
  );
  await t.apply('S1');
  await t.call('sendDeviceCommand', { code: 'S1', channel: 1, command: 'on' });
  await assert.rejects(
    t.call('setDeviceCheck', { code: 'S1', channel: 1, kind: 'commands', value: true }),
    /«Включить» и «Выключить»/,
  );
  await assert.rejects(
    t.call('setDeviceCheck', { code: 'S1', channel: 2, kind: 'event', value: true }),
    /не получено/,
  );
  await t.call('recordChannelFailure', { code: 'S1', channel: 1, observed: 'Включилась правая' });
  assert.equal(t.view('S1').channels[0].failure.observed, 'Включилась правая');
  await assert.rejects(
    t.call('sendDeviceCommand', { code: 'S1', channel: 1, command: 'off' }),
    /недоступен/,
  );
  await assert.rejects(
    t.call('recordChannelFailure', { code: 'S1', channel: 2, observed: '   ' }),
    /Опишите/,
  );
  await t.call('retryChannel', { code: 'S1', channel: 1 });
  assert.equal(t.view('S1').channels[0].failure, null);
  assert.equal(t.view('S1').channels[0].commands.on, false, 'повтор начинается с нуля');

  await finishTwoChannels(t);
  const done = t.view('S1');
  assert.deepEqual(
    done.channels.map((ch) => ch.done),
    [true, true],
  );
  assert.equal(done.done, true);
  const history = t.row().pairingHistory.map((h) => h.text);
  assert.equal(history.filter((x) => x === 'Печать одной пары общих наклеек').length, 1);
  assert.equal(
    history.filter((x) => x === 'Логическое устройство завершено автоматически').length,
    2,
  );
});

test('stage moves to «Проверка комплекта» only when all positions done and no extras', async () => {
  const t = setup();
  await t.bind('S1');
  await t.bind('S2');
  await t.bind('Ws1');
  await finishTwoChannels(t);
  await finishSingleSwitch(t, 'S2');
  await t.api.demoAddExtraDevice({ rowId: 'a3', actorId: 'w1', expectedRevision: t.rev() });

  // Датчик протечки: настроек нет, проверка по событию.
  const ws = t.view('Ws1');
  assert.equal(ws.settings.required, false);
  assert.equal(ws.commandable, false);
  assert.equal(ws.hint, 'Намочите контакты датчика');
  await t.event('Ws1');
  assert.equal(t.view('Ws1').fresh.detail, 'Протечка обнаружена');
  await t.call('setDeviceCheck', { code: 'Ws1', kind: 'functional', value: true });
  await t.call('recordDeviceLabelPrint', { code: 'Ws1' });
  for (const kind of ['printok', 'device', 'slot']) {
    await t.call('setDeviceCheck', { code: 'Ws1', kind, value: true });
  }
  let state = t.storage.dump();
  assert.deepEqual(deviceStageBlockers(state, t.row()), [
    'Уберите или разберите лишние устройства',
  ]);
  assert.equal(t.row().phase, 'devices');
  const extra = t.row().pairingExtras[0].deviceId;
  await t.call('removeExtraDevice', { deviceId: extra });
  // Удаление последнего блокера сразу завершает этап.
  state = t.storage.dump();
  assert.deepEqual(deviceStageBlockers(state, t.row()), []);
  assert.equal(t.row().phase, 'tests');
  assert.deepEqual(deviceStageView(state, t.row()).counters, {
    physicalBound: 5,
    physicalTotal: 5,
    logicalDone: 6,
    logicalTotal: 6,
  });
  // Дерево flowTree прототипа: logicalPositions в порядке снимка, канал — отдельный узел.
  const items = deviceStageView(state, t.row()).logical;
  assert.deepEqual(
    items.map((item) => [item.key, item.channel, item.roomName, item.done]),
    [
      ['H1', null, 'Кухня', true],
      ['S1~1', 1, 'Кухня', true],
      ['S1~2', 2, 'Кухня', true],
      ['S2', null, 'Кухня', true],
      ['H2', null, 'Санузел', true],
      ['Ws1', null, 'Санузел', true],
    ],
  );
  assert.equal(items.find((item) => item.code === 'Ws1').sn, null, 'S/N датчика не показывается');
  assert.ok(items.find((item) => item.code === 'S2').sn, 'S/N выключателя показывается');
  assert.equal(items[1].label, 'Левая клавиша');
});

test('stage auto-advances to tests with history; late device event is not accepted', async () => {
  const t = setup();
  await t.bind('S1');
  await t.bind('S2');
  await t.bind('Ws1');
  await finishTwoChannels(t);
  await t.event('Ws1');
  await t.call('setDeviceCheck', { code: 'Ws1', kind: 'functional', value: true });
  await t.call('recordDeviceLabelPrint', { code: 'Ws1' });
  for (const kind of ['printok', 'device', 'slot']) {
    await t.call('setDeviceCheck', { code: 'Ws1', kind, value: true });
  }
  const before = t.storage.dump().rows.find((r) => r.id === 'a3');
  assert.equal(before.phase, 'devices');
  await finishSingleSwitch(t, 'S2');
  const row = t.row();
  assert.equal(row.phase, 'tests');
  assert.equal(row.deviceStageHistory.at(-1).from, 'devices');
  assert.equal(row.deviceStageHistory.at(-1).to, 'tests');
  assert.equal(row.pairingHistory.at(-1).text, 'Этап завершён автоматически: Устройства');
  const state = t.storage.dump();
  assert.deepEqual(ingestDeviceEvent(state, { deviceId: row.bound.Ws1 }), {
    outcome: 'not-in-work',
  });
});

test('pause blocks UC-08 commands; reject resets results of the position', async () => {
  const t = setup();
  await t.bind('S2');
  await t.apply('S2');
  await t.call('sendDeviceCommand', { code: 'S2', command: 'on' });
  await t.call('setDeviceCheck', { code: 'S2', kind: 'functional', value: true });

  const state = t.storage.dump();
  state.rows.find((r) => r.id === 'a3').paused = true;
  t.storage.put(state);
  await assert.rejects(
    t.call('sendDeviceCommand', { code: 'S2', command: 'off' }),
    (e) => e.code === 'BLOCKED',
  );
  assert.deepEqual(ingestDeviceEvent(t.storage.dump(), { deviceId: t.row().bound.S2 }), {
    outcome: 'not-in-work',
  });
  await assert.rejects(
    t.api.setDeviceCheck({
      role: 'line',
      actorId: 'w1',
      rowId: 'a3',
      code: 'S2',
      kind: 'functional',
      value: false,
      expectedRevision: t.rev(),
    }),
    (e) => e.code === 'FORBIDDEN',
  );

  const resumed = t.storage.dump();
  resumed.rows.find((r) => r.id === 'a3').paused = false;
  t.storage.put(resumed);
  await t.call('rejectPairedDevice', { code: 'S2' });
  const row = t.row();
  assert.equal(row.deviceSettingsApplied.S2, undefined);
  assert.equal(row.deviceEvidence.S2, undefined);
  assert.equal(row.deviceChecks.S2, undefined);
});
