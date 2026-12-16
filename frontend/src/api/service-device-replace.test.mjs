// UC-18 × UC-07/UC-08: сервисная замена прибора отгруженной квартиры.
// Весь путь — штатные команды application API ЛК (демо-сервер) без подстановки работы в сид:
// подготовка → Hn → устройства → проверка комплекта → упаковка и пломба → отгрузка (РП) →
// заявка застройщика → решение и назначение (РП) → начало сервиса (наладчик) →
// «Заменить устройство» → повторная наладка и проверки → завершение сервиса без повторной упаковки.
// Отрицательные проверки единого предиката — на копии реального состояния после начала сервиса.
import { unpackStoredKitState } from './kit-lifecycle.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationApi } from './application.ts';
import { assemblyManifest, preparationChecks } from './assembly-start.ts';
import { registryForWorkspace } from '../cabinet-route.ts';
import { headIdentityState } from './work-session.ts';
import { initialRegistryState } from '../demo/initial-state.ts';
import { devicePairingReason, devicePairingView, finishFlowAdapter } from './device-pairing.ts';
import {
  clientServiceAssemblyContext,
  publicServiceContexts,
  serviceAssemblyContext,
  SERVICE_CONTEXT_TEXT,
} from './service-assembly.ts';
import {
  assemblyFinishView,
  finishFlowAdapterFrom,
  finishGate,
} from '../assembly_finish/projection.ts';
import { finishDemoState } from '../assembly_finish/test-fixtures.ts';
import { assemblyStage } from '../assembly-route.ts';
import { validateRegistry } from './http-application.ts';

const KEY = 'smarthome-sdds-registry-v1';
const ID = 'a2';
const flow = finishFlowAdapterFrom(finishFlowAdapter);

async function harness(initial = initialRegistryState()) {
  const data = new Map([[KEY, JSON.stringify(initial)]]);
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  const api = await createApplicationApi({ mode: 'demo', storage });
  const h = { api, data, bound: null, actor: null };
  h.state = () => unpackStoredKitState(JSON.parse(data.get(KEY)));
  h.row = () => h.state().rows.find((r) => r.id === ID);
  h.enter = async (actorId) => {
    await api.switchDemoAccount({ actorId });
    h.bound = registryForWorkspace(api, await api.getWorkspace({ objectId: 'o1' }));
    h.actor = actorId;
  };
  h.registry = () => h.bound.getRegistry();
  h.call = async (name, input = {}) =>
    h.bound[name]({ rowId: ID, ...input, expectedRevision: (await h.registry()).revision });
  h.pairing = async () => {
    const r = await h.registry();
    return devicePairingView(
      r,
      r.rows.find((x) => x.id === ID),
      h.actor,
    );
  };
  h.finish = async () => {
    const r = await h.registry();
    const v = assemblyFinishView(
      r,
      r.rows.find((x) => x.id === ID),
      h.actor,
      flow,
      {
        scenarioRun: 'emulated',
      },
    );
    return { r, v };
  };
  h.svc = (name, input = {}) => api[name]({ objectId: 'o1', ...input });
  return h;
}

async function completePosition(h, code) {
  const find = async () => (await h.pairing()).positions.find((p) => p.code === code);
  if (!(await find()).binding) {
    await h.call('startDevicePairing', { code });
    await h.call('demoEmitPairingDevice', { code });
  }
  let pos = await find();
  if (pos.check.settings?.required && !pos.check.settings.done) {
    await h.call('applyDeviceSettings', { code });
    await h.api.settleDeviceOperations();
    pos = await find();
  }
  if (pos.check.multi) {
    for (const ch of pos.check.channels) {
      await h.call('sendDeviceCommand', { code, channel: ch.index, command: 'on' });
      await h.call('sendDeviceCommand', { code, channel: ch.index, command: 'off' });
      await h.call('setDeviceCheck', { code, channel: ch.index, kind: 'commands', value: true });
      await h.call('demoDeviceEvent', { code, channel: ch.index });
      await h.call('setDeviceCheck', { code, channel: ch.index, kind: 'event', value: true });
    }
  } else {
    if (pos.check.canCommand) await h.call('sendDeviceCommand', { code, command: 'on' });
    else await h.call('demoDeviceEvent', { code });
    await h.call('setDeviceCheck', { code, kind: 'functional', value: true });
  }
  await h.call('recordDeviceLabelPrint', { code });
  for (const kind of ['printok', 'device', 'slot'])
    await h.call('setDeviceCheck', { code, kind, value: true });
  return (await find()).status;
}

async function passFinalChecks(h) {
  const confirm = async (key, extra = {}, method = 'setFinalCheck') => {
    const { r, v } = await h.finish();
    await h.bound[method]({
      rowId: ID,
      expectedRevision: r.revision,
      contextToken: v.contextToken,
      key,
      ...extra,
    });
  };
  const { v } = await h.finish();
  assert.equal(v.tests.active, true, v.reason);
  for (const { key } of v.tests.rows) {
    if (key === 'final_count')
      await confirm(key, { value: v.tests.counts.physicalPlanned }, 'setFinalCount');
    else if (key.startsWith('final_online_')) await confirm(key, {}, 'runFinalScenario');
    await confirm(key, { value: true });
  }
}

async function packAndSeal(h) {
  const photo = async (kind, code = '') => {
    let { r, v } = await h.finish();
    const file = new File([new Uint8Array([137, 80, 78, 71])], `${code || kind}.png`, {
      type: 'image/png',
      lastModified: Date.now(),
    });
    const staged = await h.bound.stagePackingPhoto({
      rowId: ID,
      expectedRevision: r.revision,
      contextToken: v.contextToken,
      kind,
      code,
      file,
      takenAt: new Date().toISOString(),
    });
    ({ r, v } = await h.finish());
    await h.bound.attachPackingPhoto({
      rowId: ID,
      expectedRevision: r.revision,
      contextToken: v.contextToken,
      kind,
      code,
      uploadId: staged.uploadId,
    });
  };
  const command = async (name, extra) => {
    const { r, v } = await h.finish();
    await h.bound[name]({
      rowId: ID,
      expectedRevision: r.revision,
      contextToken: v.contextToken,
      signature: v.packing.signature,
      ...extra,
    });
  };
  const check = (key) => command('setPackingCheck', { key, value: true });
  for (const p of h.row().snapshot.positions) await photo('devices', p.code);
  await check('pack0');
  await command('buildKitDocument');
  await check('pack1');
  await photo('box');
  await check('pack3');
  await command('downloadSealPdf');
  await check('sealreceived');
  await check('sealglue');
  await photo('sealed');
}

// Новая квартира a2 штатного демо (назначен w1, шаблон t1) до начатого сервиса.
async function serviceStarted() {
  // Сид: начатый сервис 501 (Р-131 у w1) переносим к w2 – проекция w1 содержит только
  // квартиру теста.
  const initial = initialRegistryState();
  const seeded = initial.rows.find((r) => r.id === 'a9');
  seeded.worker = 'w2';
  seeded.workCase.workerId = 'w2';
  for (const item of initial.services) if (item.apt === 'a9') item.worker = 'w2';
  const h = await harness(initial);
  await h.enter('w1');
  // У w1 в демо активна a3 — сначала штатная пауза (одна активная квартира).
  await h.bound.changeWorkSession({
    rowId: 'a3',
    action: 'pause',
    pauseReason: 'Прочее',
    expectedRevision: (await h.registry()).revision,
  });
  const dto = await h.registry();
  await h.bound.startAssembly({
    rowId: ID,
    token: assemblyManifest(
      dto.rows.find((r) => r.id === ID),
      dto.templates,
    ).token,
    expectedRevision: dto.revision,
    confirmations: Object.fromEntries(preparationChecks.map((c) => [c.key, true])),
  });
  for (const head of h.row().snapshot.positions.filter((p) => p.type.startsWith('head-'))) {
    const base = { code: head.code };
    await h.call('confirmSpeakerApp', base);
    await h.call('confirmSpeakerSerial', { ...base, sn: `SN-${head.code}` });
    await h.call('demoSpeakerPhrase', base);
    for (const [name, extra] of [
      ['confirmHeadIdentity', { confirmed: true }],
      ['confirmHeadMarking', { printed: true, deviceLabel: true, slotLabel: true }],
    ]) {
      const r = await h.registry();
      await h.bound[name]({
        rowId: ID,
        ...base,
        ...extra,
        expectedRevision: r.revision,
        expectedBinding: headIdentityState(
          r,
          r.rows.find((x) => x.id === ID),
          'w1',
          head.code,
        ).token,
      });
    }
  }
  assert.equal(h.row().phase, 'devices');
  for (const p of (await h.pairing()).positions)
    assert.equal(await completePosition(h, p.code), 'Готово');
  assert.equal(h.row().phase, 'tests');
  await passFinalChecks(h);
  assert.equal(h.row().phase, 'packing');
  await packAndSeal(h);
  assert.equal(h.row().sealed, true);
  await h.enter('rp');
  await h.svc('createShipment', { apartmentIds: [ID], date: '2026-12-09', basis: 'Акт № 7' });
  assert.equal(h.row().shipped, true);
  // Р-131: сервис – «Вернуть в работу» отгруженного комплекта интегратором, без упаковки.
  // У w1 a3 на паузе (выше) – Р-131 (общий лимит), другой активной квартиры нет.
  h.beforeAssign = h.state();
  h.beforeStart = h.state();
  const back = await h.bound.returnToWork({
    rowId: ID,
    reason: 'Не работает датчик протечки',
    workerId: 'w1',
    stage: 'devices',
    expectedRevision: (await h.registry()).revision,
  });
  h.requestId = back.serviceId;
  await h.enter('w1');
  return h;
}

let base;
const started = async () => {
  base ??= await serviceStarted();
  return base;
};
// Копия реального состояния после начала сервиса — отдельный экземпляр API.
async function fork(mutate) {
  const source = await started();
  const state = source.state();
  mutate?.(
    state,
    state.rows.find((r) => r.id === ID),
  );
  const h = await harness(state);
  h.requestId = source.requestId;
  await h.enter('w1');
  return h;
}
const completion = { completion: 'Заменён датчик протечки' };

test('сервис в работе: UI ведёт к «Заменить устройство» на любом этапе, прочие команды закрыты', async () => {
  const h = await fork();
  const r = await h.registry();
  const row = r.rows.find((x) => x.id === ID);
  // Клиент видит только минимальную проекцию заявки, без журнала services.
  assert.equal('services' in r, false);
  assert.deepEqual(r.serviceContexts, { [ID]: { active: true } });
  assert.equal(assemblyStage(row, r, 'w1'), 'devices');
  assert.equal(assemblyStage(row, { ...r, serviceContexts: {} }, 'w1'), null);
  assert.equal(assemblyStage(row, r, 'w2'), null);
  const view = await h.pairing();
  assert.equal(view.service, true);
  assert.equal(view.resetReason, '');
  // Р-131: возврат на «Устройства» – этап открыт как в сборке, привязки сохранены.
  assert.equal(view.reason, '');
  assert.ok(view.positions.every((p) => p.binding));
  await assert.rejects(h.call('startDevicePairing', { code: 'Ws1' }), { code: 'BLOCKED' });
  // Возврат на «Итоговые проверки»: «Устройства» закрыты, «Заменить устройство» доступна.
  const t = await harness((await started()).beforeStart);
  await t.enter('rp');
  await t.bound.returnToWork({
    rowId: ID,
    reason: 'Проверить сценарии',
    workerId: 'w1',
    stage: 'tests',
    expectedRevision: (await t.registry()).revision,
  });
  await t.enter('w1');
  const late = await t.pairing();
  assert.match(late.reason, /^Сервис: для замены/);
  assert.equal(late.resetReason, '');
  assert.ok(late.positions.every((p) => p.binding && p.status === 'Готово'));
  await assert.rejects(t.call('startDevicePairing', { code: 'Ws1' }), { code: 'BLOCKED' });
  // HTTP-ветка принимает проекцию (контракт fail closed).
  assert.doesNotThrow(() =>
    validateRegistry(
      { ...r, rows: r.rows.map((x) => ({ ...x, snapshot: undefined, tpl: null })) },
      r.session,
    ),
  );
});

test('замена прибора: инвалидация, негатив до подтверждения, позитив после без повторной упаковки', async () => {
  const h = await fork();
  const before = h.row();
  const oldDevice = before.bound.Ws1;
  await h.call('rejectPairedDevice', { code: 'Ws1' });
  let row = h.row();
  assert.equal(row.phase, 'devices');
  assert.equal(row.bound.Ws1, undefined);
  // Р-131: этап «Устройства» выбран при возврате в работу – запись перехода одна, от РП.
  assert.deepEqual(row.deviceStageHistory.at(-1), {
    ...row.deviceStageHistory.at(-1),
    from: 'shipped',
    to: 'devices',
    reason: 'service',
    actorId: 'rp',
  });
  assert.equal(row.finalChecks, undefined);
  assert.deepEqual(row.packing, before.packing, 'упаковка и пломба сохраняются');
  // Негатив: затронутые шаги не подтверждены заново.
  const revision = h.state().revision;
  await assert.rejects(h.svc('completeServiceWork', { requestId: h.requestId, ...completion }), {
    code: 'CONFLICT',
    reason: 'STEPS_NOT_CONFIRMED',
  });
  assert.equal(h.state().revision, revision);
  // Мастер ведёт на «Устройства»: новая привязка Ws1; проверки этапа заново (Р-59).
  const r = await h.registry();
  assert.equal(
    assemblyStage(
      r.rows.find((x) => x.id === ID),
      r,
      'w1',
    ),
    'devices',
  );
  assert.equal((await h.pairing()).reason, '');
  assert.equal(await completePosition(h, 'Ws1'), 'Готово');
  assert.equal(h.row().phase, 'devices', 'остальные позиции этапа ещё не проверены');
  for (const p of (await h.pairing()).positions)
    if (p.code !== 'Ws1') assert.equal(await completePosition(h, p.code), 'Готово', p.code);
  row = h.row();
  assert.notEqual(row.bound.Ws1, oldDevice);
  assert.equal(row.phase, 'tests');
  assert.deepEqual(
    row.deviceStageHistory.map((x) => x.to),
    ['tests', 'devices', 'tests'],
  );
  await assert.rejects(h.svc('completeServiceWork', { requestId: h.requestId, ...completion }), {
    reason: 'STEPS_NOT_CONFIRMED',
  });
  await passFinalChecks(h);
  row = h.row();
  assert.equal(row.phase, 'packing');
  assert.equal(row.sealed, false, 'повторной пломбы нет');
  assert.deepEqual(row.packing, before.packing, 'повторной упаковки нет');
  assert.deepEqual(row.readySnapshot, before.readySnapshot);
  assert.deepEqual(
    row.finishHistory.map((x) => x.to),
    ['packing', 'sealed', 'tests', 'packing'],
  );
  const done = await h.svc('completeServiceWork', { requestId: h.requestId, ...completion });
  assert.equal(done.request.statusLabel, 'Завершена');
  row = h.row();
  assert.deepEqual([row.sealed, row.started, row.shipped], [true, false, true]);
  assert.equal(h.state().services.find((x) => x.id === h.requestId).status, 'Завершена');
});

test('до начала сервиса и после отгрузки без сервиса — замены нет', async () => {
  const source = await started();
  const h = await harness(source.beforeStart);
  await h.enter('w1');
  const r = await h.registry();
  assert.deepEqual(r.serviceContexts, {});
  assert.equal(
    assemblyStage(
      r.rows.find((x) => x.id === ID),
      r,
      'w1',
    ),
    null,
  );
  await assert.rejects(h.call('rejectPairedDevice', { code: 'Ws1' }), { code: 'BLOCKED' });
  const { v } = await h.finish();
  await assert.rejects(
    h.bound.setFinalCheck({
      rowId: ID,
      expectedRevision: r.revision,
      contextToken: v.contextToken,
      key: 'final_count',
      value: true,
    }),
    { code: 'BLOCKED', reason: 'SHIPPED' },
  );
});

test('fail closed: другой наладчик, pending, связь с UC-12, расхождение назначения, житель, грант', async () => {
  const cases = [
    ['другой наладчик квартиры', null, 'w2'],
    // pending — общая причина сессии (serviceSessionReason), не часть контекста.
    [
      'running check',
      (s, row) => Object.assign(row, { checkInProgress: 'test-check' }),
      'w1',
      'session',
    ],
    [
      'заявка связана с работой по изменению',
      (s, row) => {
        s.services.find((x) => x.apt === ID && x.status === 'Работы начаты').workId = 'cw-1';
        row.workCase.workId = 'cw-1';
      },
    ],
    [
      'открытая работа по изменению',
      (s, row) =>
        Object.assign(row, {
          changeWork: { id: 'cw-1', kind: 'update', status: 'В работе', source: row.snapshot },
        }),
    ],
    [
      'назначение заявки ≠ текущему наладчику',
      (s, row) => Object.assign(row.workCase, { workerId: 'w2' }),
    ],
    [
      'исполнитель заявки ≠ назначенному квартиры (request.worker)',
      (s) => {
        s.services.find((x) => x.apt === ID && x.status === 'Работы начаты').worker = 'w2';
      },
    ],
    [
      'нет журнала services, есть клиентская проекция в состоянии сервера',
      (s) => {
        delete s.services;
        s.serviceContexts = { [ID]: { active: true } };
      },
    ],
    [
      'нет канонического serviceId ни у заявки, ни у зеркала',
      (s, row) => {
        delete s.services.find((x) => x.apt === ID && x.status === 'Работы начаты').id;
        delete row.workCase.serviceId;
      },
    ],
    ['зеркало другого объекта', (s, row) => Object.assign(row.workCase, { obj: 'o2' })],
    ['зеркало другой строки', (s, row) => Object.assign(row.workCase, { rowId: 'a3' })],
    [
      'заявка другого объекта (objectId)',
      (s) => {
        s.services.find((x) => x.apt === ID && x.status === 'Работы начаты').objectId = 'o2';
      },
    ],
    ['зеркало без исполнителя', (s, row) => Object.assign(row.workCase, { workerId: null })],
    ['у жителя', (s, row) => Object.assign(row, { resident: true })],
    [
      'две начатые заявки',
      (s) =>
        s.services.push({
          ...s.services.find((x) => x.apt === ID && x.status === 'Работы начаты'),
          id: 'SRV-X',
        }),
    ],
    [
      'нет гранта на объект',
      (s) => {
        const w1 = s.people.find((p) => p.id === 'w1');
        w1.objects = w1.objects.filter((o) => o !== 'o1');
      },
    ],
  ];
  const source = await started();
  for (const [name, mutate, actor = 'w1', layer = 'context'] of cases) {
    const state = source.state();
    const row = state.rows.find((r) => r.id === ID);
    mutate?.(state, row);
    if (actor !== 'w1') {
      assert.equal(serviceAssemblyContext(state, row, actor), null, name);
      assert.notEqual(devicePairingReason(state, row, actor, { reset: true }), '', name);
      continue;
    }
    if (layer === 'context') {
      assert.equal(serviceAssemblyContext(state, row, 'w1'), null, name);
      // Эмиссия реестра: для отказавшей строки — ничего (ни наличия заявки, ни связи).
      if (Array.isArray(state.rows))
        assert.deepEqual(
          publicServiceContexts(state, state.rows, { technician: true, actorId: 'w1' }),
          {},
          name,
        );
    }
    const reason = devicePairingReason(state, row, 'w1', { reset: true });
    assert.notEqual(reason, '', name);
    const h = await harness(state);
    const revision = state.revision;
    // Сокращённая форма changeWork не проходит схему демо-хранилища — сервер отказывает
    // целиком (CORRUPT, без записи); предикат выше проверен на том же состоянии.
    const opened = await h.api.switchDemoAccount({ actorId: 'w1' }).then(
      () => true,
      (error) => {
        assert.equal(error.code, 'CORRUPT', name);
        return false;
      },
    );
    if (!opened) continue;
    await assert.rejects(
      h.api.rejectPairedDevice({
        objectId: 'o1',
        rowId: ID,
        code: 'Ws1',
        expectedRevision: revision,
      }),
      (e) => ['BLOCKED', 'FORBIDDEN', 'NOT_FOUND'].includes(e.code),
      name,
    );
    assert.equal(h.state().revision, revision, name);
  }
  // Связанная заявка/расхождение — честный текст отдельного контекста.
  const state = source.state();
  state.rows.find((r) => r.id === ID).workCase.workerId = 'w2';
  assert.equal(
    devicePairingReason(
      state,
      state.rows.find((r) => r.id === ID),
      'w1',
      { reset: true },
    ),
    SERVICE_CONTEXT_TEXT,
  );
});

test('пауза штатной командой закрывает замену и итоговые проверки до «Продолжить»', async () => {
  const h = await fork();
  await assert.rejects(h.call('changeWorkSession', { action: 'pause' }), {
    code: 'VALIDATION',
    message: 'Выберите причину паузы',
  });
  await h.call('changeWorkSession', { action: 'pause', pauseReason: 'Нет оборудования' });
  assert.equal(h.row().paused, true);
  const view = await h.pairing();
  assert.match(view.resetReason, /приостановлена/);
  const revision = h.state().revision;
  await assert.rejects(h.call('rejectPairedDevice', { code: 'Ws1' }), { code: 'BLOCKED' });
  assert.equal(h.state().revision, revision);
  await h.call('changeWorkSession', { action: 'resume' });
  assert.equal((await h.pairing()).resetReason, '');
});

test('проекция serviceContexts: только своя рабочая строка, внешней стороне пусто, HTTP fail closed', async () => {
  const h = await fork();
  for (const actor of ['w2', 'rp', 'dev']) {
    await h.enter(actor);
    const own = (await h.registry()).serviceContexts;
    // У w2 – свой сервис сида (501), строки теста нет.
    assert.deepEqual(own, actor === 'w2' ? { a9: { active: true } } : {}, actor);
  }
  await h.enter('w1');
  const r = await h.registry();
  const body = { ...r, rows: r.rows.map((x) => ({ ...x, snapshot: undefined, tpl: null })) };
  const session = r.session;
  // Положительный контроль в том же fixture: законная capability проходит.
  assert.doesNotThrow(() =>
    validateRegistry({ ...body, serviceContexts: r.serviceContexts }, session),
  );
  assert.doesNotThrow(() => validateRegistry({ ...body, serviceContexts: {} }, session));
  const contract = { code: 'CONTRACT' };
  const bad = [
    { [ID]: { active: true, id: 'SRV-104' } },
    { [ID]: { active: true, linked: false } },
    { [ID]: { active: false } },
    { [ID]: { active: 'yes' } },
    { [ID]: {} },
    { a3: { active: true } },
    { nope: { active: true } },
    [],
    null,
  ];
  for (const serviceContexts of bad)
    assert.throws(
      () => validateRegistry({ ...body, serviceContexts }, session),
      contract,
      JSON.stringify(serviceContexts),
    );
  const legal = { ...body, serviceContexts: r.serviceContexts };
  // Другой наладчик/роль сессии: capability чужой строки — CONTRACT.
  assert.throws(() => validateRegistry(legal, { ...session, actorId: 'w2' }), contract);
  // Право — rights.commission (грант наладчика), не основная роль: без гранта тот же ответ,
  // валидный с {} (положительный контроль), отклоняется именно из-за capability.
  for (const role of ['admin', 'engineer', 'rp']) {
    const other = { ...session, role };
    const as = (serviceContexts, commission) => ({
      ...body,
      roles: { ...body.roles, [role]: body.roles[role] || 'Роль' },
      capabilities: { [role]: { ...body.capabilities.tech, commission } },
      serviceContexts,
    });
    assert.doesNotThrow(() => validateRegistry(as({}, false), other), role);
    assert.throws(() => validateRegistry(as(r.serviceContexts, false), other), contract, role);
    // Совмещённая роль с грантом наладчика — та же capability законна.
    assert.doesNotThrow(() => validateRegistry(as(r.serviceContexts, true), other), role);
  }
  for (const role of ['dev', 'manager'])
    assert.throws(() => validateRegistry(legal, { ...session, role }), contract, role);
  // Строка с испорченным зеркалом: без serviceId / другой исполнитель / у жителя.
  const mutated = (fn) => ({
    ...legal,
    rows: legal.rows.map((x) => (x.id === ID ? fn(structuredClone(x)) : x)),
  });
  for (const [name, fn] of [
    ['без serviceId', (x) => (delete x.workCase.serviceId, x)],
    ['другой исполнитель зеркала', (x) => ((x.workCase.workerId = 'w2'), x)],
    ['не отгружена', (x) => ((x.shipped = false), x)],
  ])
    assert.throws(() => validateRegistry(mutated(fn), session), contract, name);
});

test('клиентский контекст замены: только проекция active без связи и зеркало строки, fail closed', async () => {
  const h = await fork();
  const r = await h.registry();
  const row = r.rows.find((x) => x.id === ID);
  assert.deepEqual(r.serviceContexts, { [ID]: { active: true } });
  assert.ok(clientServiceAssemblyContext(r, row, 'w1'));
  // Проекция в реестре клиента не превращается в серверный контекст (нет журнала services).
  assert.equal(serviceAssemblyContext(r, row, 'w1'), null);
  const variants = [
    ['нет проекции', (x) => delete x.serviceContexts],
    ['пустая проекция', (x) => (x.serviceContexts = {})],
    ['active:false', (x) => (x.serviceContexts[ID].active = false)],
    ['linked:true', (x) => (x.serviceContexts[ID].linked = true)],
    ['active не boolean', (x) => (x.serviceContexts[ID].active = 'true')],
    ['нет serviceId в зеркале', (x, y) => delete y.workCase.serviceId],
    ['зеркало не «В работе»', (x, y) => (y.workCase.status = 'Завершена')],
    ['workId в зеркале', (x, y) => (y.workCase.workId = 'cw-1')],
    ['не отгружена', (x, y) => (y.shipped = false)],
    ['у жителя', (x, y) => (y.resident = true)],
    ['не начата', (x, y) => (y.started = false)],
  ];
  for (const [name, mutate] of variants) {
    const x = structuredClone(r);
    const y = x.rows.find((item) => item.id === ID);
    mutate(x, y);
    assert.equal(clientServiceAssemblyContext(x, y, 'w1'), null, name);
    const view = devicePairingView(x, y, 'w1');
    assert.equal(view.service, false, name);
    assert.notEqual(view.resetReason, '', name);
  }
  assert.equal(clientServiceAssemblyContext(r, row, 'w2'), null, 'другой наладчик');
});

test('обычная сборка: шаг «Устройства» по последнему переходу — без регрессии', () => {
  const state = finishDemoState();
  const row = state.rows.find((x) => x.id === 'a3');
  const at = '2026-12-08T10:05:00.000Z';
  const steps = (r) => finishGate(state, r, 'w1', flow).gate.stepsDone;
  assert.equal(row.workCase, undefined);
  assert.equal(steps(row).devices, true, 'devices → tests');
  assert.equal(finishGate(state, row, 'w1', flow).first, 'tests');
  // Обычный поток пишет только to:'tests' (device-checks); повтор перехода — тот же итог.
  row.deviceStageHistory = [...row.deviceStageHistory, { from: 'devices', to: 'tests', at }];
  assert.equal(steps(row).devices, true, 'повторный devices → tests');
  // Нет перехода — шаг не пройден, активен «Устройства» (как раньше).
  assert.equal(steps({ ...row, deviceStageHistory: [] }).devices, false);
  assert.equal(finishGate(state, { ...row, deviceStageHistory: [] }, 'w1', flow).first, 'devices');
  // Обычная сборка после итоговых проверок — активна «Упаковка» (servicePacked не действует).
  const packed = {
    ...row,
    phase: 'packing',
    finishHistory: [{ from: 'tests', to: 'packing', actorId: 'w1', at }],
  };
  assert.notEqual(finishGate(state, packed, 'w1', flow).first, null);
});

test('совмещённый РП+наладчик: capability и замена по гранту; обычный РП — пусто и CONTRACT', async () => {
  const source = await started();
  const h = await harness(source.beforeStart);
  await h.enter('rp');
  // Р-131: наладчика выбирают в окне «Вернуть в работу» – здесь совмещённый РП+наладчик.
  await h.bound.returnToWork({
    rowId: ID,
    reason: 'Не работает датчик протечки',
    workerId: 'rp2',
    stage: 'devices',
    expectedRevision: (await h.registry()).revision,
  });
  // Обычный РП (не наладчик): ни capability, ни этапа мастера.
  let r = await h.registry();
  assert.deepEqual(r.serviceContexts, {});
  await h.enter('rp2');
  // Р-131 (общий лимит): у rp2 других активных квартир нет.
  assert.equal(h.bound.role ?? (await h.api.getWorkspace({ objectId: 'o1' })).role, 'rp');
  r = await h.registry();
  const row = r.rows.find((x) => x.id === ID);
  assert.equal(r.session.role, 'rp');
  assert.equal(r.capabilities.rp.commission, true);
  assert.deepEqual(r.serviceContexts, { [ID]: { active: true } });
  // Тело как в HTTP-тесте выше (без снимков строк — их проверяет отдельный контракт).
  const strip = (x) => ({
    ...x,
    rows: x.rows.map((y) => ({ ...y, snapshot: undefined, tpl: null })),
  });
  assert.doesNotThrow(() => validateRegistry(strip(r), r.session));
  assert.doesNotThrow(() => validateRegistry({ ...strip(r), serviceContexts: {} }, r.session));
  assert.equal(assemblyStage(row, r, 'rp2'), 'devices');
  const view = devicePairingView(r, row, 'rp2');
  assert.equal(view.service, true);
  assert.equal(view.resetReason, '');
  await h.call('rejectPairedDevice', { code: 'Ws1' });
  assert.equal(h.row().bound.Ws1, undefined);
  // Подлинный не-наладчик: обычный РП после начала сервиса — пустая карта; чужая capability
  // в его ответе — CONTRACT (commission false).
  await h.enter('rp');
  r = await h.registry();
  assert.deepEqual(r.serviceContexts, {});
  assert.equal(r.capabilities.rp.commission, false);
  assert.doesNotThrow(() => validateRegistry(strip(r), r.session));
  assert.throws(
    () => validateRegistry({ ...strip(r), serviceContexts: { [ID]: { active: true } } }, r.session),
    { code: 'CONTRACT' },
  );
});

// Follow-up Hn (flowHeadWrong → flowHeadReturn → flowResetPosition(i=1) → flowInvalidate(a, 1)).
async function rebindSpeaker(h, code, sn) {
  await h.call('confirmSpeakerApp', { code });
  await h.call('confirmSpeakerSerial', { code, sn });
  await h.call('demoSpeakerPhrase', { code });
  for (const [name, extra] of [
    ['confirmHeadIdentity', { confirmed: true }],
    ['confirmHeadMarking', { printed: true, deviceLabel: true, slotLabel: true }],
  ]) {
    const r = await h.registry();
    const row = r.rows.find((x) => x.id === ID);
    const identity = headIdentityState(r, row, 'w1', code, { client: true });
    assert.equal(identity.reason, '', `${name}: ${identity.reason}`);
    await h.bound[name]({
      rowId: ID,
      code,
      ...extra,
      expectedRevision: r.revision,
      expectedBinding: identity.token,
    });
  }
}

const prefix = (after, before, name) =>
  assert.deepEqual((after || []).slice(0, (before || []).length), before || [], name);

// Р-132: «Заменить устройство» подчинённых по одному (rejectPairedDevice).
async function unbindDependents(h, dependents) {
  for (const code of dependents) await h.call('rejectPairedDevice', { code });
}

test('Hn в сервисе (Р-132): замена колонки закрыта, пока привязаны подчинённые; после отвязки – повторная привязка, без повторной упаковки', async () => {
  const h = await fork();
  const before = h.row();
  const oldHead = before.bound.H1;
  const dependents = ['S1', 'Ws1', 'Ms1', 'S2'];
  let r = await h.registry();
  assert.equal(
    assemblyStage(
      r.rows.find((x) => x.id === ID),
      r,
      'w1',
    ),
    'devices',
  );
  let { view } = await h.bound.getHeadBinding({ rowId: ID, code: 'H1' });
  assert.deepEqual(view.dependents, dependents);
  assert.equal(view.returnReason, 'Сначала отвяжите подчинённые устройства');
  const blockedAt = h.state().revision;
  await assert.rejects(h.call('returnHeadDevice', { code: 'H1' }), {
    code: 'BLOCKED',
    message: 'Сначала отвяжите подчинённые устройства',
  });
  assert.equal(h.state().revision, blockedAt, 'отказ без записи');
  // Автопереноса нет: подчинённые отвязывает наладчик.
  await unbindDependents(h, dependents.slice(0, 3));
  ({ view } = await h.bound.getHeadBinding({ rowId: ID, code: 'H1' }));
  assert.deepEqual(view.dependents, ['S2']);
  assert.equal(view.returnReason, 'Сначала отвяжите подчинённые устройства');
  await unbindDependents(h, ['S2']);
  ({ view } = await h.bound.getHeadBinding({ rowId: ID, code: 'H1' }));
  assert.deepEqual(view.dependents, []);
  assert.equal(view.returnReason, '');
  await h.call('returnHeadDevice', { code: 'H1' });
  let row = h.row();
  assert.equal(row.phase, 'heads');
  for (const code of ['H1', ...dependents]) assert.equal(row.bound[code], undefined, code);
  assert.equal(row.headBindings?.H1, undefined);
  assert.equal(row.finalChecks, undefined);
  // Незатронутые исторические доказательства не перезаписаны: упаковка/пломба, readySnapshot,
  // истории — только дописаны.
  assert.deepEqual(row.packing, before.packing, 'упаковка и её доказательства сохраняются');
  assert.deepEqual(row.readySnapshot, before.readySnapshot);
  for (const name of [
    'headStageHistory',
    'deviceStageHistory',
    'headBindingHistory',
    'headCheckHistory',
    'headIdentityHistory',
    'finishHistory',
    'finishJournal',
    'pairingHistory',
  ])
    prefix(row[name], before[name], name);
  assert.deepEqual(
    [row.headStageHistory.at(-1), row.deviceStageHistory.at(-1)].map((x) => [
      x.to,
      x.reason,
      x.code,
    ]),
    [
      ['heads', 'service-reset', 'H1'],
      ['heads', 'service-reset', 'H1'],
    ],
  );
  // Негатив до подтверждения: завершение сервиса и команды «Устройств» закрыты, без записи.
  const revision = h.state().revision;
  await assert.rejects(h.svc('completeServiceWork', { requestId: h.requestId, ...completion }), {
    code: 'CONFLICT',
    reason: 'STEPS_NOT_CONFIRMED',
  });
  await assert.rejects(h.call('startDevicePairing', { code: 'Ws1' }), { code: 'BLOCKED' });
  assert.equal(h.state().revision, revision);
  // positionDone(Hn) не засчитывается по старому выходу heads→devices: даже подтверждённая
  // новая привязка до нового перехода «Головные» → «Устройства» — не готовая позиция.
  {
    const probe = structuredClone(h.row());
    probe.headBindings = {
      ...probe.headBindings,
      H1: { status: 'confirmed', deviceId: 'dev-new' },
    };
    probe.bound = { ...probe.bound, H1: 'dev-new' };
    assert.equal(flow.positionDone(h.state(), probe, 'H1'), false);
    probe.headStageHistory = [...probe.headStageHistory, { from: 'heads', to: 'devices' }];
    assert.equal(flow.positionDone(h.state(), probe, 'H1'), true);
  }
  // Мастер ведёт на «Головные»: новая колонка (другой S/N) → сверка → маркировка → «Устройства».
  r = await h.registry();
  assert.equal(
    assemblyStage(
      r.rows.find((x) => x.id === ID),
      r,
      'w1',
    ),
    'heads',
  );
  await rebindSpeaker(h, 'H1', 'SN-H1-NEW');
  row = h.row();
  assert.notEqual(row.bound.H1, oldHead);
  assert.equal(row.phase, 'devices');
  assert.equal(row.headStageHistory.at(-1).to, 'devices');
  for (const code of dependents) assert.equal(await completePosition(h, code), 'Готово', code);
  assert.equal(h.row().phase, 'tests');
  await assert.rejects(h.svc('completeServiceWork', { requestId: h.requestId, ...completion }), {
    reason: 'STEPS_NOT_CONFIRMED',
  });
  await passFinalChecks(h);
  row = h.row();
  assert.equal(row.phase, 'packing');
  assert.equal(row.sealed, false, 'повторной пломбы нет');
  assert.deepEqual(row.packing, before.packing, 'повторной упаковки нет');
  const done = await h.svc('completeServiceWork', { requestId: h.requestId, ...completion });
  assert.equal(done.request.statusLabel, 'Завершена');
  assert.deepEqual([h.row().sealed, h.row().started], [true, false]);
});

test('Hn в сервисе fail closed: без начатого сервиса, на паузе, при поиске, другой наладчик', async () => {
  const source = await started();
  // До начала сервиса (отгружена) — ни «Заменить устройство», ни записи.
  {
    const h = await harness(source.beforeStart);
    await h.enter('w1');
    const revision = h.state().revision;
    await assert.rejects(h.call('returnHeadDevice', { code: 'H1' }), { code: 'BLOCKED' });
    assert.equal(h.state().revision, revision);
  }
  // Пауза сервиса — штатная причина паузы; после «Продолжить» доступно.
  {
    const h = await fork();
    await h.call('changeWorkSession', { action: 'pause', pauseReason: 'Нет оборудования' });
    const { view } = await h.bound.getHeadBinding({ rowId: ID, code: 'H1' });
    assert.notEqual(view.returnReason, '');
    const revision = h.state().revision;
    await assert.rejects(h.call('returnHeadDevice', { code: 'H1' }), { code: 'BLOCKED' });
    assert.equal(h.state().revision, revision);
    await h.call('changeWorkSession', { action: 'resume' });
    // После паузы остаётся только Р-132: подчинённые привязаны.
    assert.equal(
      (await h.bound.getHeadBinding({ rowId: ID, code: 'H1' })).view.returnReason,
      'Сначала отвяжите подчинённые устройства',
    );
  }
  // Активный поиск этой квартиры — сначала штатная остановка (отмену в УД не заявляем).
  {
    const h = await fork((s) => {
      s.pairingSearches = {
        ...(s.pairingSearches || {}),
        o1: { id: 'ps-x', rowId: ID, obj: 'o1', head: 'H1', active: true, actorId: 'w1' },
      };
    });
    const revision = h.state().revision;
    await assert.rejects(h.call('returnHeadDevice', { code: 'H1' }), {
      code: 'BLOCKED',
      message: 'Сначала остановите поиск устройств',
    });
    assert.equal(h.state().revision, revision);
  }
  // Расхождение назначения (request.worker) — единый серверный предикат, без записи.
  {
    const h = await fork((s) => {
      s.services.find((x) => x.apt === ID && x.status === 'Работы начаты').worker = 'w2';
    });
    const revision = h.state().revision;
    await assert.rejects(h.call('returnHeadDevice', { code: 'H1' }), { code: 'BLOCKED' });
    assert.equal(h.state().revision, revision);
  }
});

test('Hn-сверка в сервисе: пауза и pending закрывают сверку; клиентский флаг сервер не принимает', async () => {
  const h = await fork();
  await unbindDependents(h, ['S1', 'Ws1', 'Ms1', 'S2']);
  await h.call('returnHeadDevice', { code: 'H1' });
  await h.call('confirmSpeakerApp', { code: 'H1' });
  await h.call('confirmSpeakerSerial', { code: 'H1', sn: 'SN-H1-NEW' });
  await h.call('demoSpeakerPhrase', { code: 'H1' });
  const identity = async (extra = {}) => {
    const r = await h.registry();
    const token = headIdentityState(
      r,
      r.rows.find((x) => x.id === ID),
      'w1',
      'H1',
      {
        client: true,
      },
    ).token;
    return h.bound.confirmHeadIdentity({
      rowId: ID,
      code: 'H1',
      confirmed: true,
      expectedRevision: r.revision,
      expectedBinding: token,
      ...extra,
    });
  };
  // Пауза сервиса: серверная причина — правило паузы сервиса, без записи.
  await h.call('changeWorkSession', { action: 'pause', pauseReason: 'Нет оборудования' });
  let state = h.state();
  let row = state.rows.find((x) => x.id === ID);
  assert.equal(headIdentityState(state, row, 'w1', 'H1').reason, 'Работа уже приостановлена');
  let revision = state.revision;
  await assert.rejects(identity(), { code: 'BLOCKED', message: 'Работа уже приостановлена' });
  assert.equal(h.state().revision, revision);
  await h.call('changeWorkSession', { action: 'resume' });
  // pending — общая причина сессии, без записи.
  state = h.state();
  state.rows.find((x) => x.id === ID).checkInProgress = 'test-check';
  const p = await harness(state);
  await p.enter('w1');
  row = state.rows.find((x) => x.id === ID);
  assert.match(headIdentityState(state, row, 'w1', 'H1').reason, /завершения поиска или операции/);
  revision = p.state().revision;
  const r = await p.registry();
  await assert.rejects(
    p.bound.confirmHeadIdentity({
      rowId: ID,
      code: 'H1',
      confirmed: true,
      expectedRevision: r.revision,
      expectedBinding: headIdentityState(
        r,
        r.rows.find((x) => x.id === ID),
        'w1',
        'H1',
        {
          client: true,
        },
      ).token,
    }),
    { code: 'BLOCKED' },
  );
  assert.equal(p.state().revision, revision);
  // Сервер не принимает клиентский режим: при расхождении назначения (request.worker) и
  // подложенной проекции serviceContexts в состоянии команда с client:true в запросе — отказ.
  const forged = h.state();
  forged.services.find((x) => x.apt === ID && x.status === 'Работы начаты').worker = 'w2';
  forged.serviceContexts = { [ID]: { active: true } };
  const f = await harness(forged);
  await f.enter('w1');
  revision = f.state().revision;
  await assert.rejects(f.call('returnHeadDevice', { code: 'H1', client: true }), {
    code: 'BLOCKED',
  });
  await assert.rejects(
    f.bound.confirmHeadIdentity({
      rowId: ID,
      code: 'H1',
      confirmed: true,
      client: true,
      expectedRevision: revision,
      expectedBinding: 'x',
    }),
    { code: 'BLOCKED' },
  );
  await assert.rejects(f.call('rejectPairedDevice', { code: 'Ws1', client: true }), {
    code: 'BLOCKED',
  });
  assert.equal(f.state().revision, revision);
});
