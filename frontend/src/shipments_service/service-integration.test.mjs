// UC-18 поверх опубликованного R4: application API ЛК (доверенная сессия демо-логина),
// сид нового демо, наследие сохранённых данных, назначение, связь с решением по версии.
import { unpackStoredKitState } from '../api/kit-lifecycle.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationApi } from '../api/application.ts';
import { initialRegistryState } from '../demo/initial-state.ts';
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

test('сид нового демо: явная история SRV-101…104, зеркало строки, сессия решает роль', async () => {
  const state = initialRegistryState();
  assert.deepEqual(
    state.services.map((item) => [item.id, item.apt, item.status]),
    [
      ['SRV-101', 'a6', 'Завершена'],
      ['SRV-102', 'a9', 'Отклонена'],
      ['SRV-103', 'a9', 'Подтверждена'],
      ['SRV-104', 'a12', 'Подтверждена'],
    ],
  );
  const a9 = state.rows.find((row) => row.id === 'a9');
  assert.deepEqual(
    [a9.service, a9.workCase.serviceId, a9.workCase.status],
    [true, 'SRV-103', 'Подтверждена'],
  );
  assert.equal(state.rows.find((row) => row.id === 'a6').service, undefined);
  const { api, as } = await setup();
  await as('dev');
  const dev = await view(api, 'a9');
  assert.equal(dev.open.id, 'SRV-103');
  assert.equal(dev.open.author.name, 'Застройщик Демо');
  assert.deepEqual(dev.open.allowedActions, []);
  assert.deepEqual(
    dev.history.map((item) => item.id),
    ['SRV-102'],
  );
  // Роль и актор – только из сессии: подмена в теле отклоняется.
  await assert.rejects(api.getApartmentService({ ...o1, apartmentId: 'a9', role: 'admin' }), {
    code: 'FORBIDDEN',
  });
  await assert.rejects(view(api, 'a3'), { code: 'FORBIDDEN', reason: 'OUT_OF_SCOPE' });
  await assert.rejects(api.getApartmentService({ objectId: 'o3', apartmentId: 'a9' }), {
    code: 'NOT_FOUND',
  });
});

test('передать → решить → назначить → начать → закрыть (fail closed) → история', async () => {
  const { api, as, storage } = await setup();
  await as('dev');
  const before = await view(api, 'a6');
  assert.equal(before.actions.requestService.allowed, true);
  assert.equal(before.history[0].id, 'SRV-101');
  const created = await api.createServiceRequest({
    ...o1,
    apartmentId: 'a6',
    problem: '  Не работает выключатель в коридоре  ',
    place: 'Квартира',
    idempotencyKey: 'k1',
  });
  assert.equal(created.request.id, 'SRV-105');
  assert.equal(created.request.origin, 'Застройщик');
  const replay = await api.createServiceRequest({
    ...o1,
    apartmentId: 'a6',
    problem: 'Не работает выключатель в коридоре',
    place: 'Квартира',
    idempotencyKey: 'k1',
  });
  assert.equal(replay.replayed, true);
  assert.equal(storage.state().services.length, 5);
  assert.equal(serviceInviteBlocker({ id: 'a6' }, storage.state()).reason, 'SERVICE_OPEN');
  // Застройщик не решает свою заявку; решает РП интегратора.
  await assert.rejects(api.approveServiceRequest({ ...o1, requestId: 'SRV-105' }), {
    code: 'FORBIDDEN',
  });
  await as('rp');
  const pending = await view(api, 'a6');
  assert.deepEqual(pending.open.allowedActions, ['approve', 'reject', 'assignWorker']);
  await api.approveServiceRequest({ ...o1, requestId: 'SRV-105', comment: 'Принято' });
  // Назначение наладчика по правилу прототипа для открытой заявки.
  const preview = await api.previewAssignment({ kind: 'worker', ids: ['a6', 'a9', 'a7'] });
  assert.deepEqual(
    preview.items.map((item) => [item.id, item.reason]),
    [
      ['a6', ''],
      // SRV-103 по 501 в демо начата: смена наладчика – только после безопасной паузы.
      ['a9', 'Сначала безопасная пауза'],
      ['a7', 'Комплект у жителя'],
    ],
  );
  await api.assign({
    kind: 'worker',
    ids: ['a6'],
    targetId: 'w1',
    expectedRevision: preview.revision,
  });
  assert.equal(storage.state().rows.find((row) => row.id === 'a6').workCase.workerId, 'w1');
  await as('w1');
  const approved = await view(api, 'a6');
  assert.deepEqual(approved.open.allowedActions, ['start']);
  assert.equal(approved.open.blockers.start, undefined);
  const active = storage.state().rows.find((row) => row.id === 'a3');
  const started = await api.startServiceWork({ ...o1, requestId: 'SRV-105' });
  assert.deepEqual(
    storage.state().rows.find((row) => row.id === 'a3'),
    active,
  );
  assert.equal(started.request.statusLabel, 'Исполняется');
  const row = storage.state().rows.find((item) => item.id === 'a6');
  assert.deepEqual(
    [row.sealed, row.started, row.paused, row.workCase.status],
    [false, true, false, 'В работе'],
  );
  // Закрытие: проверки мастера наладки не подключены – fail closed, без записи.
  const inWork = await view(api, 'a6');
  assert.equal(inWork.open.blockers.complete.reason, 'STEPS_NOT_CONFIRMED');
  const at = storage.state().revision;
  await assert.rejects(
    api.completeServiceWork({ ...o1, requestId: 'SRV-105', completion: 'Заменён' }),
    {
      code: 'CONFLICT',
      reason: 'STEPS_NOT_CONFIRMED',
      message: 'Сначала повторно подтвердите затронутые шаги наладки',
    },
  );
  assert.equal(storage.state().revision, at);
  assert.equal(
    storage.state().services.find((item) => item.id === 'SRV-105').status,
    'Работы начаты',
  );
});

test('отзыв автором закрывает заявку: история, флаг снят, приглашение не блокируется', async () => {
  const { api, as, storage } = await setup();
  await as('rp');
  await api.createServiceRequest({
    ...o1,
    apartmentId: 'a6',
    problem: 'Проверить хаб',
    place: 'Стенд',
  });
  await as('dev');
  await assert.rejects(api.withdrawServiceRequest({ ...o1, requestId: 'SRV-105' }), {
    code: 'FORBIDDEN',
  });
  await as('rp');
  await api.withdrawServiceRequest({ ...o1, requestId: 'SRV-105' });
  const state = storage.state();
  const a6 = state.rows.find((row) => row.id === 'a6');
  assert.deepEqual([a6.service, a6.workCase], [undefined, undefined]);
  assert.equal(serviceInviteBlocker(a6, state), null);
  const after = await view(api, 'a6');
  assert.equal(after.open, null);
  assert.deepEqual(
    after.history.map((item) => [item.id, item.status]),
    [
      ['SRV-105', 'Отозвана'],
      ['SRV-101', 'Завершена'],
    ],
  );
  const registry = await api.getRegistry(o1);
  assert.equal(registry.rows.find((row) => row.id === 'a6').service, undefined);
});

test('наследие: сохранённый boolean без заявки не выдаётся за факт и блокирует действия', async () => {
  const legacy = initialRegistryState();
  delete legacy.services;
  delete legacy.serviceSequence;
  for (const row of legacy.rows) delete row.workCase;
  legacy.rows.find((row) => row.id === 'a9').service = true;
  const { api, as } = await setup(legacy);
  await as('rp');
  const old = await view(api, 'a9');
  assert.deepEqual([old.open, old.legacyServiceOpen, old.history.length], [null, true, 0]);
  assert.equal(old.actions.requestService.blocker.reason, 'SERVICE_ALREADY_OPEN');
  const preview = await api.previewAssignment({ kind: 'worker', ids: ['a9'] });
  assert.equal(preview.items[0].reason, 'Открыт сервис или работа по изменению');
  assert.ok(
    serviceInviteBlocker(
      legacy.rows.find((row) => row.id === 'a9'),
      legacy,
    ),
  );
});

test('повреждённая схема state.services – демоданные отклоняются целиком', () => {
  const state = initialRegistryState();
  state.services.push({ ...state.services[2], id: 'SRV-999' });
  const store = createDemoStore(memory(state));
  assert.throws(() => store.read(), { code: 'CORRUPT' });
});

test('К10 ожидает одобрения без записи решения; в К11 инженер дополняет эту же заявку', async () => {
  const state = initialRegistryState();
  state.templates.push({
    ...extraWs(state.templates.find((t) => t.id === 't1')),
    id: 't1-v3',
    version: 3,
  });
  const { api, as, storage } = await setup(state);
  await as('engineer');
  await api.createServiceRequest({
    ...o1,
    apartmentId: 'a6',
    place: 'Стенд',
    problem: 'Проверка комплекта',
    idempotencyKey: 'manual-service',
  });
  await as('engineer');
  const pending = await api.getRegistry(o1);
  assert.equal(pending.rows.find((r) => r.id === 'a6').templateState.key, 'decision');
  const raw = storage.state();
  for (const choice of ['apply', 'keep'])
    for (const command of ['previewTemplateVersionDecision', 'decideTemplateVersion'])
      await assert.rejects(
        api[command]({
          ...o1,
          rowId: 'a6',
          targetId: 't1-v3',
          choice,
          reason: 'Согласовано',
          expectedRevision: pending.revision,
        }),
        { code: 'BLOCKED' },
      );
  assert.deepEqual(storage.state(), raw);
  await as('dev');
  await api.approveServiceRequest({ ...o1, requestId: 'SRV-105' });
  await as(storage.state().rows.find((r) => r.id === 'a6').worker);
  await assert.rejects(api.startServiceWork({ ...o1, requestId: 'SRV-105' }), {
    code: 'CONFLICT',
    reason: 'VERSION_PENDING',
    details: { check: 'versionDecision' },
  });
  await as('engineer');
  const registry = await api.getRegistry(o1);
  await api.previewTemplateVersionDecision({
    ...o1,
    rowId: 'a6',
    targetId: 't1-v3',
    choice: 'keep',
    reason: 'Согласовано',
    expectedRevision: registry.revision,
  });
  const result = await api.decideTemplateVersion({
    ...o1,
    rowId: 'a6',
    targetId: 't1-v3',
    choice: 'apply',
    expectedRevision: registry.revision,
  });
  const saved = storage.state();
  const request = saved.services.find((item) => item.workId === result.workId);
  assert.deepEqual(
    [request.id, request.origin, request.place, request.status, request.by, request.problem],
    ['SRV-105', 'Интегратор', 'Стенд', 'Подтверждена', 'engineer', 'Проверка комплекта'],
  );
  const a6 = saved.rows.find((row) => row.id === 'a6');
  assert.deepEqual(
    [a6.workCase.serviceId, a6.workCase.status, a6.service, result.workCaseId],
    ['SRV-105', 'Подтверждена', true, a6.workCase.id],
  );
  await as('dev');
  const linked = await view(api, 'a6');
  assert.equal(linked.open.linkedWorkId, result.workId);
  assert.deepEqual(linked.open.allowedActions, []);
});

for (const command of ['rejectServiceRequest', 'withdrawServiceRequest']) {
  test(`К10: ${command} снимает ожидание, сохраняя конфигурацию и срок приглашения`, async () => {
    const state = initialRegistryState();
    state.templates.push({
      ...extraWs(state.templates.find((t) => t.id === 't1')),
      id: 't1-v3',
      version: 3,
    });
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
    await as('engineer');
    const card = async () => (await api.getRegistry(o1)).rows.find((r) => r.id === 'a6');
    const original = await card();
    const request = await api.createServiceRequest({
      ...o1,
      apartmentId: 'a6',
      place: 'Стенд',
      problem: 'Проверить связь',
    });
    assert.equal((await card()).templateState.key, 'decision');
    if (command === 'rejectServiceRequest') await as('dev');
    await api[command]({
      ...o1,
      requestId: request.request.id,
      ...(command === 'rejectServiceRequest' ? { comment: 'Связь восстановлена' } : {}),
    });
    await as('engineer');
    assert.deepEqual((await card()).templateState, original.templateState);
    const row = storage.state().rows.find((r) => r.id === 'a6');
    const initial = state.rows.find((r) => r.id === 'a6');
    for (const key of ['tpl', 'version', 'snapshot', 'packing', 'versionDecisions'])
      assert.deepEqual(row[key], initial[key]);
    assert.deepEqual(storage.state().residentInvitations, state.residentInvitations);
  });
}

test('проекция приглашений застройщика: заявка → «Сервис» сразу после ACK, отзыв/отклонение → обратно', async () => {
  const { api, as } = await setup();
  const handoff = async () => {
    const overview = await api.getInvitationOverview(o1);
    return Object.fromEntries(overview.rows.map((row) => [row.rowId, row.handoff]));
  };
  await as('dev');
  assert.deepEqual(await handoff(), {
    a6: 'blocked',
    a7: 'archive',
    a9: 'service',
    a12: 'service',
  });
  const create = (key) =>
    api.createServiceRequest({
      ...o1,
      apartmentId: 'a6',
      problem: 'Не работает выключатель',
      place: 'Квартира',
      idempotencyKey: key,
    });
  const first = await create('ov-1');
  assert.equal((await handoff()).a6, 'service');
  // Не автор (менеджер застройщика) отозвать не может: отказ не меняет проекцию.
  await as('manager');
  await assert.rejects(api.withdrawServiceRequest({ ...o1, requestId: first.request.id }), {
    code: 'FORBIDDEN',
  });
  assert.equal((await handoff()).a6, 'service');
  await as('dev');
  await api.withdrawServiceRequest({ ...o1, requestId: first.request.id });
  assert.equal((await handoff()).a6, 'blocked');
  const second = await create('ov-2');
  assert.equal((await handoff()).a6, 'service');
  await as('rp');
  await api.rejectServiceRequest({ ...o1, requestId: second.request.id, comment: 'Не требуется' });
  await as('dev');
  assert.deepEqual(await handoff(), {
    a6: 'blocked',
    a7: 'archive',
    a9: 'service',
    a12: 'service',
  });
  // Подтверждённая (открытая) заявка остаётся «Сервис» до завершения.
  const third = await create('ov-3');
  await as('rp');
  await api.approveServiceRequest({ ...o1, requestId: third.request.id, comment: '' });
  await as('dev');
  assert.equal((await handoff()).a6, 'service');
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
  await as('dev');
  const created = await api.createServiceRequest({
    ...o1,
    apartmentId: 'a3',
    problem: 'Не срабатывает датчик протечки',
    place: 'Квартира',
  });
  const requestId = created.request.id;
  await as('rp');
  await api.approveServiceRequest({ ...o1, requestId, comment: 'Выезд' });
  await as('w1');
  await api.startServiceWork({ ...o1, requestId });
  assert.deepEqual([a3().sealed, a3().started, a3().workCase.status], [false, true, 'В работе']);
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
  await service.completeServiceWork(w1, {
    ...o1,
    requestId,
    completion: 'Датчик проверен',
    workTypes: ['Сервисные'],
  });
  const done = storage.state().services.find((item) => item.id === requestId);
  assert.equal(done.status, 'Завершена');
  assert.deepEqual([a3().sealed, a3().started], [true, false]);
  assert.equal(JSON.stringify(a3().readySnapshot), ready, 'исходный снимок готовности неизменен');
});

test('исполнитель заявки: упаковщик A, переназначение на B до старта, B завершает; A и расхождение — отказ', async () => {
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
  await as('dev');
  const created = await api.createServiceRequest({
    ...o1,
    apartmentId: 'a3',
    problem: 'Проверить выключатель',
    place: 'Квартира',
  });
  const requestId = created.request.id;
  const request = () => storage.state().services.find((item) => item.id === requestId);
  assert.equal(request().worker, 'w1', 'заявка создана при назначенном A');
  await as('rp');
  await api.approveServiceRequest({ ...o1, requestId, comment: 'Выезд' });
  const preview = await api.previewAssignment({ kind: 'worker', ids: ['a3'] });
  assert.equal(preview.items[0].reason, '');
  await api.assign({
    kind: 'worker',
    ids: ['a3'],
    targetId: 'w2',
    expectedRevision: preview.revision,
  });
  assert.deepEqual([a3().worker, a3().workCase.workerId, request().worker], ['w2', 'w2', 'w2']);
  // Данные до синхронизации назначения (исполнитель заявки отстал от строки): старт
  // назначенного B выравнивает его и отражает в журнале.
  const stale = storage.state();
  stale.services.find((item) => item.id === requestId).worker = 'w1';
  storage.setItem(KEY, JSON.stringify(stale));
  await as('w2');
  await api.startServiceWork({ ...o1, requestId });
  assert.match(storage.state().audit[0].text, /^Начат сервис .+; исполнитель заявки: /);
  assert.deepEqual([request().worker, request().startedBy], ['w2', 'w2']);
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
      workTypes: ['Сервисные'],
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
        workTypes: ['Сервисные'],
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
      workTypes: ['Сервисные'],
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
      workTypes: ['Сервисные'],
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
    workTypes: ['Сервисные'],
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
    workTypes: ['Сервисные'],
  });
  assert.equal(request().status, 'Завершена');
  assert.equal(JSON.stringify(a3().readySnapshot), ready);
});
