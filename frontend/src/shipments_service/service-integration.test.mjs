// UC-18 (Р-131) поверх application API ЛК (доверенная сессия демо-логина): сервис – это
// «Вернуть в работу» отгруженного комплекта (К9) без повторной упаковки; сид, наследие
// сохранённых заявок, назначение, решение по версии, приглашение жителя.
import { unpackStoredKitState } from '../api/kit-lifecycle.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationApi } from '../api/application.ts';
import { freshCabinetState, initialRegistryState } from '../demo/initial-state.ts';
import { createDemoStore } from '../api/demo.ts';
import { serviceInviteBlocker } from './service-rules.ts';
import { createServiceRequestService } from './service-api.ts';
import { assemblyCompletionBlocker } from '../assembly_finish/completion.ts';

// v8.12 commitChange: версия без вмешательства наладчика применяется «без работ», поэтому для
// сценариев с работами целевая версия добавляет устройство (configDiff «Физический состав»).
const extraWs = (t) => ({
  ...t,
  positions: [
    ...t.positions,
    { ...t.positions.find((p) => p.code === 'Ws1'), code: 'Ws9', positionId: t.id + ':Ws9' },
  ],
});

function memory(initial) {
  const data = new Map(initial ? [['smarthome-sdds-registry-v1', JSON.stringify(initial)]] : []);
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    state: () => unpackStoredKitState(JSON.parse(data.get('smarthome-sdds-registry-v1') || 'null')),
  };
}
const o1 = { objectId: 'o1' };
async function setup(initial) {
  const storage = memory(initial);
  const api = await createApplicationApi({ mode: 'demo', storage });
  const as = (actorId) => api.switchDemoAccount({ actorId });
  return { api, as, storage };
}
const view = (api, apartmentId) => api.getApartmentService({ ...o1, apartmentId });

const registryRevision = async (api) => (await api.getRegistry(o1)).revision;
// «Вернуть в работу» К9 – единственный способ начать сервис (Р-131).
const serviceBack = async (api, rowId, workerId, extra = {}) =>
  api.returnToWork({
    ...o1,
    rowId,
    reason: 'Не работает выключатель в коридоре',
    workerId,
    stage: 'tests',
    expectedRevision: await registryRevision(api),
    ...extra,
  });

test('сид нового демо: завершённый SRV-101 и начатый SRV-103, зеркало строки, сессия решает роль', async () => {
  const state = initialRegistryState();
  assert.deepEqual(
    state.services.map((item) => [item.id, item.apt, item.status]),
    [
      ['SRV-101', 'a6', 'Завершена'],
      ['SRV-103', 'a9', 'Работы начаты'],
    ],
  );
  const a9 = state.rows.find((row) => row.id === 'a9');
  assert.deepEqual(
    [a9.service, a9.workCase.serviceId, a9.workCase.status, a9.paused, a9.kitStatus],
    [true, 'SRV-103', 'В работе', true, 'K13'],
  );
  for (const id of ['a6', 'a12'])
    assert.equal(state.rows.find((row) => row.id === id).service, undefined);
  for (const item of state.services)
    for (const key of ['place', 'decision', 'workTypes', 'withdrawnAt'])
      assert.equal(Object.hasOwn(item, key), false, item.id + ' ' + key);
  const { api, as } = await setup();
  await as('dev');
  const dev = await view(api, 'a9');
  assert.equal(dev.open.id, 'SRV-103');
  assert.equal(dev.open.author.name, 'РП Демо');
  assert.equal(dev.open.statusLabel, 'Приостановлен');
  assert.deepEqual(dev.open.allowedActions, []);
  assert.equal(dev.actions.returnToService.allowed, false);
  assert.deepEqual(dev.history, []);
  // Роль и актор – только из сессии: подмена в теле отклоняется.
  await assert.rejects(api.getApartmentService({ ...o1, apartmentId: 'a9', role: 'admin' }), {
    code: 'FORBIDDEN',
  });
  await assert.rejects(view(api, 'a3'), { code: 'FORBIDDEN', reason: 'OUT_OF_SCOPE' });
  await assert.rejects(api.getApartmentService({ objectId: 'o3', apartmentId: 'a9' }), {
    code: 'NOT_FOUND',
  });
  // Заявочных команд нет: застройщик сервис не инициирует.
  for (const command of [
    'createServiceRequest',
    'approveServiceRequest',
    'rejectServiceRequest',
    'withdrawServiceRequest',
    'startServiceWork',
  ])
    assert.equal(api[command], undefined, command);
});

test('«Вернуть в работу» К9 → сервис сразу в работе, без «Упаковки»; Р-131 (общий лимит); закрытие fail closed', async () => {
  const { api, as, storage } = await setup();
  const a6 = () => storage.state().rows.find((row) => row.id === 'a6');
  // Сид хранилища демо – с учебными примерами (снимок готовности с карточкой, Р-05).
  const seeded = freshCabinetState().rows.find((row) => row.id === 'a6');
  const packing = JSON.stringify(seeded.packing);
  const ready = JSON.stringify(seeded.readySnapshot);
  // Застройщик и наладчик не начинают сервис.
  for (const who of ['dev', 'manager', 'w2']) {
    await as(who);
    await assert.rejects(serviceBack(api, 'a6', 'w2'), { code: 'FORBIDDEN' }, who);
  }
  await as('rp');
  const before = await view(api, 'a6');
  assert.equal(before.actions.returnToService.allowed, true);
  assert.equal(before.history[0].id, 'SRV-101');
  const card = await api.getReturnToWork({ ...o1, rowId: 'a6' });
  assert.equal(card.mode, 'service');
  assert.deepEqual(
    card.stages.map((s) => s.value),
    ['heads', 'devices', 'tests'],
  );
  const at = await registryRevision(api);
  await assert.rejects(serviceBack(api, 'a6', 'w2', { stage: 'packing' }), { code: 'VALIDATION' });
  await assert.rejects(serviceBack(api, 'a6', 'w2', { reason: '  ' }), {
    code: 'VALIDATION',
    message: 'Опишите работы',
  });
  // Р-131: у Наладчика 1 активна сборка квартиры 201 – сервис ему не назначается.
  await assert.rejects(serviceBack(api, 'a6', 'w1'), {
    code: 'BLOCKED',
    message: 'Сначала завершите или приостановите квартиру 201',
  });
  assert.equal(await registryRevision(api), at);
  const back = await serviceBack(api, 'a6', 'w2');
  assert.deepEqual([back.mode, back.serviceId], ['service', 'SRV-104']);
  const request = storage.state().services.find((item) => item.id === 'SRV-104');
  assert.deepEqual(
    [request.status, request.by, request.worker, request.stage, request.problem],
    ['Работы начаты', 'rp', 'w2', 'tests', 'Не работает выключатель в коридоре'],
  );
  assert.deepEqual(
    [a6().kitStatus, a6().started, a6().paused, a6().workCase.status, a6().worker],
    ['K12', true, false, 'В работе', 'w2'],
  );
  assert.equal(JSON.stringify(a6().packing), packing, 'упаковка и пломба прежние');
  assert.equal(JSON.stringify(a6().readySnapshot), ready, 'снимок готовности прежний');
  assert.equal(serviceInviteBlocker({ id: 'a6' }, storage.state()).reason, 'SERVICE_OPEN');
  // Повторно вернуть нельзя: сервис уже открыт.
  await assert.rejects(serviceBack(api, 'a6', 'w2'), { code: 'BLOCKED' });
  // Застройщик видит статус без действий.
  await as('dev');
  const dev = await view(api, 'a6');
  assert.deepEqual([dev.open.statusLabel, dev.open.allowedActions], ['В работе', []]);
  // Закрытие: проверки мастера наладки не подключены – fail closed, без записи.
  await as('w2');
  const inWork = await view(api, 'a6');
  assert.ok(inWork.open.allowedActions.includes('pause'));
  assert.equal(inWork.open.blockers.complete.reason, 'STEPS_NOT_CONFIRMED');
  const frozen = storage.state().revision;
  await assert.rejects(
    api.completeServiceWork({ ...o1, requestId: 'SRV-104', completion: 'Заменён' }),
    {
      code: 'CONFLICT',
      reason: 'STEPS_NOT_CONFIRMED',
      message: 'Сначала повторно подтвердите затронутые шаги наладки',
    },
  );
  assert.equal(storage.state().revision, frozen);
  assert.equal(
    storage.state().services.find((item) => item.id === 'SRV-104').status,
    'Работы начаты',
  );
});

test('наследие Р-131: заявки К10/К11 старых сохранений читаются как К9, завершённые остаются', async () => {
  const legacy = initialRegistryState();
  const a12 = legacy.rows.find((row) => row.id === 'a12');
  legacy.services.push(
    {
      id: 'SRV-090',
      kind: 'request',
      apt: 'a12',
      status: 'Подтверждена',
      origin: 'Застройщик',
      by: 'dev',
      at: '2026-12-08T07:15:00.000Z',
      problem: 'Старая заявка',
      place: 'Квартира',
      worker: 'w2',
      decision: { result: 'Подтверждена', by: 'rp', at: '2026-12-08T10:20:00.000Z' },
    },
    {
      id: 'SRV-091',
      kind: 'request',
      apt: 'a6',
      status: 'Отклонена',
      origin: 'Застройщик',
      by: 'dev',
      at: '2026-11-17T06:45:00.000Z',
      problem: 'Отклонённая заявка',
      place: 'Квартира',
    },
  );
  a12.service = true;
  a12.workCase = { kind: 'service', serviceId: 'SRV-090', status: 'Подтверждена' };
  a12.kitStatus = 'K11';
  legacy.services.find((item) => item.id === 'SRV-101').workTypes = ['Сервисные'];
  const { api, as, storage } = await setup(legacy);
  await as('rp');
  const old = await view(api, 'a12');
  assert.deepEqual([old.open, old.legacyServiceOpen], [null, false]);
  assert.equal(old.actions.returnToService.allowed, true);
  assert.equal((await api.getRegistry(o1)).rows.find((r) => r.id === 'a12').kitStatus, 'K9');
  assert.deepEqual(
    (await view(api, 'a6')).history.map((item) => item.id),
    ['SRV-101'],
  );
  // Первая запись сохраняет уже перенесённое состояние.
  await serviceBack(api, 'a12', 'w2');
  const state = storage.state();
  assert.deepEqual(
    state.services.map((item) => [item.id, item.status]),
    [
      ['SRV-101', 'Завершена'],
      ['SRV-103', 'Работы начаты'],
      ['SRV-104', 'Работы начаты'],
    ],
  );
  assert.equal(Object.hasOwn(state.services[0], 'workTypes'), false);
  const row = state.rows.find((item) => item.id === 'a12');
  assert.deepEqual([row.workCase.serviceId, row.kitStatus], ['SRV-104', 'K12']);
});

test('наследие: сохранённый boolean без заявки не выдаётся за факт и блокирует действия', async () => {
  const legacy = initialRegistryState();
  delete legacy.services;
  delete legacy.serviceSequence;
  for (const row of legacy.rows) delete row.workCase;
  Object.assign(
    legacy.rows.find((row) => row.id === 'a12'),
    { service: true },
  );
  const { api, as } = await setup(legacy);
  await as('rp');
  const old = await view(api, 'a12');
  assert.deepEqual([old.open, old.legacyServiceOpen, old.history.length], [null, true, 0]);
  assert.equal(old.actions.returnToService.blocker.reason, 'SERVICE_ALREADY_OPEN');
  const preview = await api.previewAssignment({ kind: 'worker', ids: ['a12'] });
  assert.equal(preview.items[0].reason, 'Открыт сервис или работа по изменению');
  assert.ok(
    serviceInviteBlocker(
      legacy.rows.find((row) => row.id === 'a12'),
      legacy,
    ),
  );
});

test('повреждённая схема state.services – демоданные отклоняются целиком', () => {
  const state = initialRegistryState();
  state.services.push({ ...state.services[1], id: 'SRV-999' });
  const store = createDemoStore(memory(state));
  assert.throws(() => store.read(), { code: 'CORRUPT' });
});

test('решение по версии в сервисе – как в сборке: блокирует только завершение', async () => {
  const state = initialRegistryState();
  state.templates.push({
    ...extraWs(state.templates.find((t) => t.id === 't1')),
    id: 't1-v3',
    version: 3,
  });
  const { api, as, storage } = await setup(state);
  await as('engineer');
  const back = await serviceBack(api, 'a6', 'w2');
  const pending = await api.getRegistry(o1);
  assert.equal(pending.rows.find((r) => r.id === 'a6').templateState.key, 'decision');
  // Работа в сервисе не заблокирована: пауза доступна; закрыть нельзя до решения.
  await as('w2');
  const inWork = await view(api, 'a6');
  assert.ok(inWork.open.allowedActions.includes('pause'));
  assert.equal(inWork.open.blockers.complete.reason, 'VERSION_PENDING');
  await as('engineer');
  const result = await api.decideTemplateVersion({
    ...o1,
    rowId: 'a6',
    targetId: 't1-v3',
    choice: 'apply',
    expectedRevision: pending.revision,
  });
  const saved = storage.state();
  const request = saved.services.find((item) => item.id === back.serviceId);
  assert.deepEqual(
    [request.workId, request.status, request.by, request.problem],
    [result.workId, 'Работы начаты', 'engineer', 'Не работает выключатель в коридоре'],
  );
  const a6 = saved.rows.find((row) => row.id === 'a6');
  assert.deepEqual(
    [a6.workCase.serviceId, a6.service, result.workCaseId],
    [back.serviceId, true, a6.workCase.id],
  );
  await as('dev');
  const linked = await view(api, 'a6');
  assert.equal(linked.open.linkedWorkId, result.workId);
  assert.deepEqual(linked.open.allowedActions, []);
});

test('приглашение жителя на время сервиса приостановлено, срок не продлевается', async () => {
  const state = initialRegistryState();
  state.residentInvitations = [
    {
      id: 'inv-service',
      rowId: 'a6',
      navToken: 'demo-inv-service',
      lifetime: 'month',
      expiresAt: Date.UTC(2027, 0, 1),
      revokedAt: null,
      replacedAt: null,
    },
  ];
  const { api, as, storage } = await setup(state);
  const handoff = async () => {
    const overview = await api.getInvitationOverview(o1);
    return Object.fromEntries(overview.rows.map((row) => [row.rowId, row.handoff]));
  };
  await as('dev');
  const initial = await handoff();
  assert.equal(initial.a9, 'service');
  assert.notEqual(initial.a6, 'service');
  await as('rp');
  await serviceBack(api, 'a6', 'w2');
  await as('dev');
  assert.equal((await handoff()).a6, 'service');
  assert.equal(
    serviceInviteBlocker({ id: 'a6' }, storage.state()).message,
    'Сначала завершите сервис',
  );
  assert.deepEqual(storage.state().residentInvitations, state.residentInvitations);
});

// Пломба настоящим писателем assembly_finish (reconcile → completePacking), без подстановки полей.
async function sealedA3() {
  const { createAssemblyFinishMethods, demoScenarioRunner } = await import(
    '../assembly_finish/methods.ts'
  );
  const { assemblyFinishView } = await import('../assembly_finish/projection.ts');
  const { finishDemoState, T0 } = await import('../assembly_finish/test-fixtures.ts');
  const { createMemoryPhotoBlobs } = await import('../assembly_finish/photo-blobs.ts');
  class ApiError extends Error {
    constructor(code, message) {
      super(message);
      this.code = code;
    }
  }
  let current = finishDemoState();
  let clock = T0 + 60_000;
  let n = 0;
  const finish = createAssemblyFinishMethods({
    photos: createMemoryPhotoBlobs(),
    newId: () => 'id' + ++n,
    read: () => structuredClone(current),
    save: (next) => {
      current = structuredClone(next);
    },
    ApiError,
    scenarioRunner: demoScenarioRunner,
    now: () => new Date((clock += 1000)).toISOString(),
  });
  const row = () => current.rows.find((r) => r.id === 'a3');
  const view = () => assemblyFinishView(current, row(), 'w1');
  const base = (extra = {}) => ({
    role: 'tech',
    actorId: 'w1',
    rowId: 'a3',
    expectedRevision: current.revision,
    contextToken: view().contextToken,
    ...extra,
  });
  const upload = async (extra) => {
    const file = new Blob(['x'.repeat(1000)], { type: 'image/jpeg' });
    const { uploadId } = await finish.stagePackingPhoto(base({ ...extra, file, takenAt: clock }));
    return finish.attachPackingPhoto(base({ ...extra, uploadId }));
  };
  await finish.setFinalCount(base({ value: '3' }));
  for (const r of view().tests.rows) {
    if (r.kind === 'scenario') await finish.runFinalScenario(base({ key: r.key }));
    await finish.setFinalCheck(base({ key: r.key, value: true }));
  }
  for (const p of view().packing.positions) await upload({ kind: 'devices', code: p.code });
  await finish.setPackingCheck(base({ key: 'pack0', value: true }));
  await finish.buildKitDocument(base({ signature: view().packing.signature }));
  await finish.setPackingCheck(base({ key: 'pack1', value: true }));
  await upload({ kind: 'box' });
  await finish.setPackingCheck(base({ key: 'pack3', value: true }));
  await finish.downloadSealPdf(base({ signature: view().packing.signature }));
  await finish.setPackingCheck(base({ key: 'sealreceived', value: true }));
  await finish.setPackingCheck(base({ key: 'sealglue', value: true }));
  await upload({ kind: 'sealed' });
  assert.equal(row().sealed, true);
  return current;
}

// Сервис вернул комплект на «Проверку комплекта»: наладчик проходит её заново тем же писателем
// assembly_finish поверх хранилища кабинета (упаковку и пломбу сервис не требует).
async function retest(storage, actorId) {
  const { createAssemblyFinishMethods, demoScenarioRunner } = await import(
    '../assembly_finish/methods.ts'
  );
  const { assemblyFinishView } = await import('../assembly_finish/projection.ts');
  const { createMemoryPhotoBlobs } = await import('../assembly_finish/photo-blobs.ts');
  const KEY = 'smarthome-sdds-registry-v1';
  const read = () => unpackStoredKitState(JSON.parse(storage.getItem(KEY)));
  const finish = createAssemblyFinishMethods({
    photos: createMemoryPhotoBlobs(),
    newId: () => 'retest-' + Math.random(),
    read,
    save: (next) => storage.setItem(KEY, JSON.stringify(next)),
    ApiError: class extends Error {
      constructor(code, message) {
        super(message);
        this.code = code;
      }
    },
    scenarioRunner: demoScenarioRunner,
  });
  const view = () => {
    const state = read();
    return assemblyFinishView(
      state,
      state.rows.find((r) => r.id === 'a3'),
      actorId,
    );
  };
  const base = (extra = {}) => ({
    role: 'tech',
    actorId,
    rowId: 'a3',
    expectedRevision: read().revision,
    contextToken: view().contextToken,
    ...extra,
  });
  await finish.setFinalCount(base({ value: '3' }));
  for (const r of view().tests.rows) {
    if (r.kind === 'scenario') await finish.runFinalScenario(base({ key: r.key }));
    await finish.setFinalCheck(base({ key: r.key, value: true }));
  }
}

test('пломба → отгрузка → сервис: исходная упаковка засчитывается, снимок не меняется', async () => {
  const { api, as, storage } = await setup(await sealedA3());
  const KEY = 'smarthome-sdds-registry-v1';
  const a3 = () => storage.state().rows.find((row) => row.id === 'a3');
  const ready = JSON.stringify(a3().readySnapshot);
  await as('rp');
  await api.createShipment({
    ...o1,
    apartmentIds: ['a3'],
    date: '2026-12-08',
    basis: 'Акт № 7',
    idempotencyKey: 'ship-a3',
  });
  assert.equal(a3().shipped, true);
  const seal = JSON.stringify(a3().packing);
  const back = await serviceBack(api, 'a3', 'w1', { reason: 'Не срабатывает датчик протечки' });
  const requestId = back.serviceId;
  assert.deepEqual([a3().sealed, a3().started, a3().workCase.status], [false, true, 'В работе']);
  await as('w1');
  await retest(storage, 'w1');
  // Демо-адаптер позиций UC-08 требует фактов этапа «Устройства», которых нет в fixture
  // assembly_finish (она начинается с phase 'tests'): шаг «Упаковка» проверяем тем же
  // service-api поверх того же хранилища с адаптером позиций fixture (как methods.test).
  const service = createServiceRequestService({
    read: () => unpackStoredKitState(JSON.parse(storage.getItem(KEY))),
    save: (next) => storage.setItem(KEY, JSON.stringify(next)),
    ApiError: class extends Error {
      constructor(code, message, extra) {
        super(message);
        Object.assign(this, { code }, extra);
      }
    },
    assemblyBlocker: (row, state, options) =>
      assemblyCompletionBlocker(row, state, { request: options?.request }),
    people: storage.state().people || [],
  });
  const w1 = { role: 'tech', actorId: 'w1', objectIds: ['o1'] };
  const inWork = await service.getApartmentService(w1, { ...o1, apartmentId: 'a3' });
  assert.equal(inWork.open.blockers.complete ?? null, null);
  assert.ok(inWork.open.allowedActions.includes('complete'));
  // Противоречивое назначение (зеркало workCase ≠ строка) — fail closed.
  const split = storage.state();
  split.rows.find((row) => row.id === 'a3').workCase.workerId = 'w2';
  const splitService = createServiceRequestService({
    read: () => structuredClone(split),
    save: () => assert.fail('без записи'),
    ApiError: Error,
    assemblyBlocker: (row, state) => assemblyCompletionBlocker(row, state),
  });
  const conflict = await splitService.getApartmentService(w1, { ...o1, apartmentId: 'a3' });
  assert.equal(conflict.open.blockers.complete.reason, 'NOT_ASSIGNED_WORKER');
  // Комментарий обязателен; отменить сервис нельзя.
  await assert.rejects(service.completeServiceWork(w1, { ...o1, requestId, completion: ' ' }), {
    code: 'VALIDATION',
  });
  await service.completeServiceWork(w1, { ...o1, requestId, completion: 'Датчик проверен' });
  const done = storage.state().services.find((item) => item.id === requestId);
  assert.deepEqual([done.status, done.completion], ['Завершена', 'Датчик проверен']);
  // «Завершить сервис» → К9, пломба и фото прежние.
  assert.deepEqual(
    [a3().shipped, a3().sealed, a3().started, a3().service],
    [true, true, false, undefined],
  );
  assert.equal(JSON.stringify(a3().packing), seal, 'та же пломба');
  assert.equal(JSON.stringify(a3().readySnapshot), ready, 'исходный снимок готовности неизменен');
});

test('исполнитель сервиса: упаковщик A, сервис назначен B, B завершает; A и расхождение — отказ', async () => {
  const { api, as, storage } = await setup(await sealedA3());
  const KEY = 'smarthome-sdds-registry-v1';
  const a3 = () => storage.state().rows.find((row) => row.id === 'a3');
  const ready = JSON.stringify(a3().readySnapshot);
  assert.equal(a3().packing.done.by, 'w1', 'исходный упаковщик A');
  await as('rp');
  await api.createShipment({
    ...o1,
    apartmentIds: ['a3'],
    date: '2026-12-08',
    basis: 'Акт № 8',
    idempotencyKey: 'ship-a3-b',
  });
  // Р-131: исполнителя выбирают в окне «Вернуть в работу»; сервис сразу начат.
  const back = await serviceBack(api, 'a3', 'w2', { reason: 'Проверить выключатель' });
  const requestId = back.serviceId;
  const request = () => storage.state().services.find((item) => item.id === requestId);
  assert.deepEqual(
    [a3().worker, a3().workCase.workerId, request().worker, request().startedBy],
    ['w2', 'w2', 'w2', 'rp'],
  );
  await retest(storage, 'w2');
  const ApiError = class extends Error {
    constructor(code, message, extra) {
      super(message);
      Object.assign(this, { code }, extra);
    }
  };
  const serviceOn = (read, save) =>
    createServiceRequestService({
      read,
      save,
      ApiError,
      assemblyBlocker: (row, state, options) =>
        assemblyCompletionBlocker(row, state, { request: options?.request }),
      people: storage.state().people || [],
    });
  const service = serviceOn(
    () => unpackStoredKitState(JSON.parse(storage.getItem(KEY))),
    (next) => storage.setItem(KEY, JSON.stringify(next)),
  );
  const A = { role: 'tech', actorId: 'w1', objectIds: ['o1'] };
  const B = { role: 'tech', actorId: 'w2', objectIds: ['o1'] };
  // Исторический упаковщик A не исполнитель: отказ без записи.
  const before = storage.getItem(KEY);
  await assert.rejects(
    service.completeServiceWork(A, {
      ...o1,
      requestId,
      completion: 'Готово',
    }),
    {
      code: 'CONFLICT',
      reason: 'NOT_ASSIGNED_WORKER',
    },
  );
  assert.equal(storage.getItem(KEY), before);
  // Исполнитель начатой заявки обязателен: отсутствие, null или чужой — fail closed, без записи
  // и без исправления на чтении.
  for (const [label, edit] of [
    ['нет поля', (item) => delete item.worker],
    ['null', (item) => (item.worker = null)],
    ['чужой', (item) => (item.worker = 'w1')],
  ]) {
    const corrupt = storage.state();
    edit(corrupt.services.find((item) => item.id === requestId));
    const frozen = JSON.stringify(corrupt);
    let current = frozen;
    const corruptService = serviceOn(
      () => unpackStoredKitState(JSON.parse(current)),
      () => assert.fail('без записи: ' + label),
    );
    const split = await corruptService.getApartmentService(B, { ...o1, apartmentId: 'a3' });
    assert.equal(split.open.blockers.complete.reason, 'NOT_ASSIGNED_WORKER', label);
    await assert.rejects(
      corruptService.completeServiceWork(B, {
        ...o1,
        requestId,
        completion: 'Готово',
      }),
      { code: 'CONFLICT', reason: 'NOT_ASSIGNED_WORKER' },
      label,
    );
    assert.equal(current, frozen, label);
    // Восстановление — только явной командой назначения (пауза B → назначение B): все записи
    // согласованы, B завершает.
    const fixed = await setup(unpackStoredKitState(JSON.parse(frozen)));
    await fixed.as('w2');
    await fixed.api.changeWorkSession({
      ...o1,
      rowId: 'a3',
      action: 'pause',
      pauseReason: 'Неисправность',
      expectedRevision: fixed.storage.state().revision,
    });
    assert.equal(
      fixed.storage.state().services.find((item) => item.id === requestId).worker ?? null,
      label === 'чужой' ? 'w1' : null,
      'пауза не исправляет поле: ' + label,
    );
    await fixed.as('rp');
    const p = await fixed.api.previewAssignment({ kind: 'worker', ids: ['a3'] });
    assert.equal(p.items[0].reason, '', label);
    await fixed.api.assign({
      kind: 'worker',
      ids: ['a3'],
      targetId: 'w2',
      expectedRevision: p.revision,
    });
    const fixedState = fixed.storage.state();
    const r = fixedState.rows.find((row) => row.id === 'a3');
    assert.deepEqual(
      [
        r.worker,
        r.workCase.workerId,
        fixedState.services.find((item) => item.id === requestId).worker,
      ],
      ['w2', 'w2', 'w2'],
      label,
    );
    const fixedService = serviceOn(
      () => unpackStoredKitState(JSON.parse(fixed.storage.getItem(KEY))),
      (next) => fixed.storage.setItem(KEY, JSON.stringify(next)),
    );
    await fixed.as('w2');
    await fixed.api.changeWorkSession({
      ...o1,
      rowId: 'a3',
      action: 'resume',
      expectedRevision: fixed.storage.state().revision,
    });
    await fixedService.completeServiceWork(B, {
      ...o1,
      requestId,
      completion: 'Готово',
    });
    assert.equal(
      fixed.storage.state().services.find((item) => item.id === requestId).status,
      'Завершена',
      label,
    );
  }
  // Штатное переназначение после старта (безопасная пауза B → A): исполнитель заявки следует
  // за строкой и workCase, A завершает, B — отказ. Отдельная копия хранилища.
  const fork = await setup(storage.state());
  const forkRow = () => fork.storage.state().rows.find((row) => row.id === 'a3');
  await fork.as('w2');
  await fork.api.changeWorkSession({
    ...o1,
    rowId: 'a3',
    action: 'pause',
    pauseReason: 'Неисправность',
    expectedRevision: fork.storage.state().revision,
  });
  await fork.as('rp');
  const again = await fork.api.previewAssignment({ kind: 'worker', ids: ['a3'] });
  assert.equal(again.items[0].reason, '');
  await fork.api.assign({
    kind: 'worker',
    ids: ['a3'],
    targetId: 'w1',
    expectedRevision: again.revision,
  });
  const forkRequest = fork.storage.state().services.find((item) => item.id === requestId);
  assert.deepEqual(
    [forkRow().worker, forkRow().workCase.workerId, forkRequest.worker],
    ['w1', 'w1', 'w1'],
  );
  const forkService = serviceOn(
    () => unpackStoredKitState(JSON.parse(fork.storage.getItem(KEY))),
    (next) => fork.storage.setItem(KEY, JSON.stringify(next)),
  );
  await assert.rejects(
    forkService.completeServiceWork(B, {
      ...o1,
      requestId,
      completion: 'Готово',
    }),
    { code: 'CONFLICT', reason: 'NOT_ASSIGNED_WORKER' },
  );
  await fork.as('w1');
  await fork.api.changeWorkSession({
    ...o1,
    rowId: 'a3',
    action: 'resume',
    expectedRevision: fork.storage.state().revision,
  });
  await forkService.completeServiceWork(A, {
    ...o1,
    requestId,
    completion: 'Готово',
  });
  assert.equal(
    fork.storage.state().services.find((item) => item.id === requestId).status,
    'Завершена',
  );
  // B — текущий исполнитель: завершает без новой упаковки; снимок неизменен.
  const ok = await service.getApartmentService(B, { ...o1, apartmentId: 'a3' });
  assert.equal(ok.open.blockers.complete ?? null, null);
  await service.completeServiceWork(B, {
    ...o1,
    requestId,
    completion: 'Выключатель проверен',
  });
  assert.equal(request().status, 'Завершена');
  assert.equal(JSON.stringify(a3().readySnapshot), ready);
});
