import test from 'node:test';
import assert from 'node:assert/strict';
import { canWork, createAssemblyFinishMethods, demoScenarioRunner } from './methods.ts';
import { assemblyFinishView, currentResults, finishKit, invalidateFinish } from './projection.ts';
import { failFinalCheck } from './final-checks.ts';
import { finishDemoState, T0 } from './test-fixtures.ts';
import { createMemoryPhotoBlobs } from './photo-blobs.ts';
import { assemblyCompletionBlocker } from './completion.ts';
import { createManualReturns } from '../returns/manual-return.ts';
import { packingProof } from '../returns/packing-proof.ts';
import { finishDisassembly } from '../change_work/engine.ts';
import { createShipmentService } from '../shipments_service/shipment-api.ts';

class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function fixture({ runner = demoScenarioRunner, state = finishDemoState() } = {}) {
  let current = state;
  let clock = T0 + 60_000;
  const photos = createMemoryPhotoBlobs();
  let n = 0;
  const api = createAssemblyFinishMethods({
    photos,
    newId: () => 'id' + ++n,
    read: () => structuredClone(current),
    save: (next) => {
      current = structuredClone(next);
    },
    ApiError,
    scenarioRunner: runner,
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
  const at = () => clock;
  const upload = async (extra) => {
    const { uploadId } = await api.stagePackingPhoto(
      base({
        ...extra,
        file: new Blob(['x'.repeat(1000)], { type: 'image/jpeg' }),
        takenAt: clock,
      }),
    );
    return api.attachPackingPhoto(base({ ...extra, uploadId }));
  };
  return {
    api,
    deps: {
      read: () => structuredClone(current),
      save: (v) => {
        current = structuredClone(v);
      },
      ApiError,
    },
    photos,
    upload,
    row,
    view,
    base,
    get state() {
      return current;
    },
    at,
  };
}

async function passTests(f) {
  await f.api.setFinalCount(f.base({ value: '3' }));
  for (const r of f.view().tests.rows) {
    if (r.kind === 'scenario') await f.api.runFinalScenario(f.base({ key: r.key }));
    await f.api.setFinalCheck(f.base({ key: r.key, value: true }));
  }
}

test('pending version allows all final checks, blocks packing commands even after entry, and keep restores packing', async () => {
  for (const publishedBeforeChecks of [true, false]) {
    const f = fixture();
    const publish = () => {
      const current = f.state.templates.find((t) => t.id === f.row().tpl);
      f.state.templates.push({ ...current, id: 'waiting-next', version: current.version + 1 });
    };
    if (publishedBeforeChecks) publish();
    assert.equal(f.view().tests.active, true);
    await passTests(f);
    if (!publishedBeforeChecks) publish();
    const original = structuredClone(f.row());
    const reason = 'Упаковка недоступна: ожидается решение инженера по версии';
    assert.equal(f.view().tests.done, true);
    assert.equal(f.view().packing.versionWait, reason);
    assert.equal(f.view().packing.active, false);
    await assert.rejects(f.api.setPackingCheck(f.base({ key: 'box', value: true })), {
      code: 'BLOCKED',
      message: reason,
    });
    assert.deepEqual(f.row(), original);
    const next = f.state.templates.find((t) => t.id === 'waiting-next');
    f.row().versionDecisions = [
      {
        family: next.family,
        version: next.version,
        choice: 'keep',
        reason: 'Сохранить собранную конфигурацию',
      },
    ];
    assert.equal(f.view().packing.active, true);
    assert.equal(f.row().paused, false);
  }
});

test('ручной возврат готового комплекта: сохранённый снимок → та же квартира на стенде → новая упаковка/пломба → разрешена отгрузка', async () => {
  const f = fixture();
  const rowId = 'a3',
    objectId = f.row().obj;
  const ship = createShipmentService(f.deps);
  // Р-77: отгрузку оформляет только РП интегратора.
  let person = { active: true, roles: ['rp'], id: 'rp', name: 'РП Демо' };
  const session = { actorId: person.id, role: 'rp', objectIds: [objectId] };
  const dispatch = {
    objectId,
    apartmentIds: [rowId],
    date: '2026-12-08',
    basis: 'Повторно принят',
  };
  const ret = createManualReturns({
    ...f.deps,
    resolve: () => ({ state: f.deps.read(), objectId, person }),
    proven: packingProof,
  });
  const request = () => ({
    rowId,
    expectedRevision: f.state.revision,
    basis: 'Повторная наладка',
    workerId: 'w1',
  });
  const work = (actorId) => {
    person = { id: actorId, active: true, roles: ['tech'] };
    return ret.updateManualReturn({ ...request(), action: 'begin' });
  };
  const pack = async () => {
    for (const p of f.view().packing.positions) await f.upload({ kind: 'devices', code: p.code });
    const check = (key) => f.api.setPackingCheck(f.base({ key, value: true }));
    await check('pack0');
    await f.api.buildKitDocument(f.base({ signature: f.view().packing.signature }));
    await check('pack1');
    await f.upload({ kind: 'box' });
    await check('pack3');
    await f.api.downloadSealPdf(f.base({ signature: f.view().packing.signature }));
    await check('sealreceived');
    await check('sealglue');
    await f.upload({ kind: 'sealed' });
  };
  await passTests(f);
  await pack();
  const original = structuredClone(f.row().readySnapshot),
    originalRecord = f.row().readySnapshot;
  // Полный разбор того же действительно опломбированного комплекта (отдельный черновик).
  const dismantled = structuredClone(f.row());
  const previous = structuredClone(dismantled.finishJournal);
  dismantled.changeWork = { target: structuredClone(dismantled.snapshot) };
  const at = new Date(f.at()).toISOString();
  finishDisassembly(f.state, dismantled, { actorId: 'w1', at });
  assert.deepEqual(dismantled.finishJournal.slice(0, previous.length), previous);
  assert.deepEqual(
    dismantled.finishJournal.slice(previous.length).map((e) => [e.key, e.by, e.at, e.revision]),
    ['prep', 'heads', 'devices', 'tests', 'packing'].map((step) => [
      'reset-' + step,
      'w1',
      at,
      f.state.revision + 1,
    ]),
  );
  assert.deepEqual(dismantled.readySnapshot, original);
  assert.equal((await ret.getManualReturn(request())).canReturn, true);
  for (const key of [
    'assemblyStart',
    'headStageHistory',
    'deviceStageHistory',
    'finishHistory',
    'finalChecks',
    'packing',
  ]) {
    const state = f.deps.read(),
      row = state.rows.find((r) => r.id === rowId);
    delete row[key];
    assert.equal(packingProof(state, row), false, key);
  }
  await ret.startManualReturn(request());
  assert.deepEqual(f.row().readySnapshot, original);
  assert.ok(f.row().packing.done);
  assert.equal((await ship.checkShipment(session, dispatch)).items[0].reason, 'KIT_IN_REWORK');
  await assert.rejects(ship.createShipment(session, dispatch), { code: 'CONFLICT' });
  await assert.rejects(work('w2'), { code: 'FORBIDDEN' });
  await assert.rejects(f.api.setReturnNewBox(f.base({ value: true })));
  await work('w1');
  assert.ok(f.row().returnToWork.startedAt);
  assert.deepEqual(
    f
      .row()
      .finishJournal.filter((e) => e.key.startsWith('reset-'))
      .map((e) => e.key),
    ['reset-tests', 'reset-packing'],
  );
  assert.equal(f.row().packing, undefined);
  await assert.rejects(ret.updateManualReturn({ ...request(), action: 'pause', reason: '' }), {
    code: 'VALIDATION',
  });
  await ret.updateManualReturn({ ...request(), action: 'pause', reason: 'Нет оборудования' });
  await ret.updateManualReturn({ ...request(), action: 'resume' });
  assert.ok(f.row().returnToWork.pauses[0].until);
  await passTests(f);
  assert.equal(f.view().packing.active, true);
  assert.match(f.view().packing.blockers.join(' '), /новую коробку/);
  assert.deepEqual(f.row().readySnapshot, original);
  await f.api.setReturnNewBox(f.base({ value: true }));
  assert.match(f.view().packing.blockers.join(' '), /список выполненных работ/);
  await ret.updateManualReturn({
    ...request(),
    action: 'report',
    workList: 'Проверено размещение',
    workTypes: ['Сервисные'],
  });
  await pack();
  assert.deepEqual(originalRecord, original);
  assert.notDeepEqual(f.row().readySnapshot, original);
  assert.equal(f.row().returnHistory.length, 1);
  assert.equal(f.row().returnHistory[0].previousReadyAt, original.at);
  assert.equal(f.row().returnToWork.status, 'Завершён');
  assert.equal(f.row().returnToWork.finishedBy, 'w1');
  assert.ok(
    f.row().readySnapshot.history.some((entry) => entry.text.includes('Доработка завершена')),
  );
  assert.equal((await ship.checkShipment(session, dispatch)).ok, true);
  assert.ok((await ship.createShipment(session, dispatch)).shipment);
  await assert.rejects(ret.startManualReturn(request()), { code: 'NOT_FOUND' });
});

test('итоговые проверки → упаковка → пломба: полный путь через API', async () => {
  const f = fixture();
  assert.equal(f.view().tests.active, true);
  assert.deepEqual(
    f.view().tests.rows.map((r) => r.key),
    [
      'final_count',
      'final_online_0',
      'final_router_off',
      'final_offline_1',
      'final_restore',
      'final_engineer_x1',
    ],
  );
  await passTests(f);
  assert.equal(f.row().phase, 'packing');
  assert.equal(f.view().tests.done, true);
  assert.equal(f.row().finalChecks.results.runs.final_online_0.requested, true);
  for (const p of f.view().packing.positions) await f.upload({ kind: 'devices', code: p.code });
  await f.api.setPackingCheck(f.base({ key: 'pack0', value: true }));
  await assert.rejects(f.api.buildKitDocument(f.base({ signature: 'old' })), {
    code: 'CONFLICT',
    message: 'Состав изменён — сформируйте PDF заново',
  });
  const doc = f.view().packing.document;
  assert.equal(doc.fileName, 'KIT-201-document.pdf');
  assert.deepEqual(doc.composition.rows.length > 0, true);
  assert.equal(doc.codes.rows.find((r) => r[0] === 'S1')[4], 'SN-S1');
  assert.equal(f.view().packing.seal.lines[2], 'Квартира 201 · KIT-201');
  await f.api.buildKitDocument(f.base({ signature: f.view().packing.signature }));
  await f.api.setPackingCheck(f.base({ key: 'pack1', value: true }));
  await f.upload({ kind: 'box' });
  await f.api.setPackingCheck(f.base({ key: 'pack3', value: true }));
  await f.api.downloadSealPdf(f.base({ signature: f.view().packing.signature }));
  await f.api.setPackingCheck(f.base({ key: 'sealreceived', value: true }));
  await f.api.setPackingCheck(f.base({ key: 'sealglue', value: true }));
  assert.equal(f.row().sealed, undefined);
  assert.deepEqual(f.view().packing.blockers, ['Сделайте фото пломбированной коробки']);
  const out = await f.upload({ kind: 'sealed' });
  assert.equal(out.sealed, true);
  assert.equal(f.row().sealed, true);
  assert.equal(f.row().started, false);
  assert.equal(f.row().phase, null);
  assert.deepEqual(
    f.row().finishHistory.map((h) => h.to),
    ['packing', 'sealed'],
  );
  const texts = f.row().finishJournal.map((j) => j.text);
  assert.ok(texts.includes('Этап завершён автоматически: Проверка комплекта'));
  assert.ok(texts.includes('Этап завершён автоматически: Упаковка'));
  assert.ok(texts.includes('Отправлен запуск сценария'));
  const ready = f.row().readySnapshot;
  assert.equal(ready.schema, 1);
  assert.equal(ready.rowId, 'a3');
  assert.equal(ready.at, f.row().finishHistory.at(-1).at);
  assert.equal(ready.seal.lines[2], 'Квартира 201 · KIT-201');
  assert.equal(JSON.stringify(ready).includes('photo-'), false, 'без ссылок на фото');
});

test('без runner запуск честно недоступен, и шаг не завершается', async () => {
  const f = fixture({ runner: null });
  await f.api.setFinalCount(f.base({ value: '3' }));
  await f.api.setFinalCheck(f.base({ key: 'final_count', value: true }));
  await assert.rejects(f.api.runFinalScenario(f.base({ key: 'final_online_0' })), {
    code: 'BLOCKED',
    reason: 'CAPABILITY_UNAVAILABLE',
  });
  await assert.rejects(f.api.setFinalCheck(f.base({ key: 'final_online_0', value: true })), {
    reason: 'SCENARIO_NOT_RUN',
    message: 'Сначала запустите сценарий и наблюдайте результат',
  });
  assert.equal(f.row().phase, 'tests');
});

test('демо-запуск помечен как эмуляция', async () => {
  const f = fixture();
  await f.api.setFinalCount(f.base({ value: '3' }));
  await f.api.setFinalCheck(f.base({ key: 'final_count', value: true }));
  const out = await f.api.runFinalScenario(f.base({ key: 'final_online_0' }));
  assert.equal(out.emulated, true);
  assert.equal(f.row().finalChecks.results.runs.final_online_0.emulated, true);
  assert.equal(f.row().finalChecks.results.checks.final_online_0, undefined);
  assert.match(f.row().finishJournal.at(-1).detail, /^Выход из дома · /);
});

test('отказ транспорта не создаёт записи', async () => {
  const f = fixture({ runner: { run: async () => ({ accepted: false }) } });
  await f.api.setFinalCount(f.base({ value: '3' }));
  await f.api.setFinalCheck(f.base({ key: 'final_count', value: true }));
  const before = f.state.revision;
  await assert.rejects(f.api.runFinalScenario(f.base({ key: 'final_online_0' })), {
    reason: 'DISPATCH_NOT_CONFIRMED',
  });
  assert.equal(f.state.revision, before);
});

test('пломба запрещена: упаковка без проверок недоступна', async () => {
  const f = fixture();
  f.row().phase = 'packing';
  assert.equal(f.view().packing.active, false);
  assert.ok(f.view().packing.blockers.includes('Не завершены итоговые проверки комплекта'));
  assert.ok(f.view().packing.blockers.includes('Сначала подтвердите шаг «Проверка комплекта»'));
  await assert.rejects(f.api.buildKitDocument(f.base()), {
    code: 'BLOCKED',
    reason: 'STEP_NOT_ACTIVE',
  });
  await assert.rejects(f.api.setPackingCheck(f.base({ key: 'sealglue', value: true })), {
    code: 'BLOCKED',
  });
  assert.notEqual(f.row().sealed, true);
});

test('браузерные данные устарели: ревизия и контекст сверяются', async () => {
  const f = fixture();
  await assert.rejects(f.api.setFinalCount(f.base({ value: '3', expectedRevision: 1 })), {
    code: 'CONFLICT',
    reason: 'REVISION',
  });
  await assert.rejects(f.api.setFinalCount(f.base({ value: '3', contextToken: 'old' })), {
    code: 'CONFLICT',
    reason: 'CONTEXT',
  });
  await assert.rejects(f.api.setFinalCount(f.base({ value: '3', role: 'engineer' })), {
    code: 'FORBIDDEN',
  });
});

test('смена привязки обесценивает результаты и откатывает этап', async () => {
  const f = fixture();
  await passTests(f);
  assert.equal(f.row().phase, 'packing');
  f.row().bound.S1 = 'dev-s1b';
  f.row().deviceBindings.S1.deviceId = 'dev-s1b';
  assert.equal(f.view().tests.confirmed, 0);
  await f.api.setFinalCount(f.base({ value: '3' }));
  assert.equal(f.row().phase, 'tests');
});

test('пауза и чужая квартира делают этап неактивным', async () => {
  const f = fixture();
  f.row().paused = true;
  assert.equal(f.view().tests.active, false);
  await assert.rejects(f.api.setFinalCount(f.base({ value: '3' })), { reason: 'STEP_NOT_ACTIVE' });
});

test('повтор итоговых проверок сбрасывает упаковку и возвращает на шаг 4', async () => {
  const f = fixture();
  await passTests(f);
  await f.upload({ kind: 'devices', code: 'H1' });
  const original = structuredClone(f.row().finishJournal);
  await f.api.repeatFinalChecks(f.base());
  assert.equal(f.row().phase, 'tests');
  assert.deepEqual(f.row().packing.photos.devices, {});
  assert.equal(f.view().tests.confirmed, 0);
  const entries = f.row().finishJournal;
  assert.deepEqual(entries.slice(0, original.length), original);
  assert.deepEqual(
    entries.slice(-2).map((e) => [e.key, e.by, e.revision]),
    [
      ['reset-tests', 'w1', f.state.revision],
      ['reset-packing', 'w1', f.state.revision],
    ],
  );
  await assert.rejects(f.api.repeatFinalChecks(f.base()));
  assert.deepEqual(f.row().finishJournal, entries);
  await passTests(f);
  assert.equal(f.row().finishJournal.filter((e) => e.key === 'step-tests').length, 2);
});

test('invalidateFinish для assembly_flow', () => {
  const row = { finalChecks: {}, packing: {}, finishHistory: [] };
  invalidateFinish(row);
  assert.equal(row.finalChecks, undefined);
  assert.equal(row.packing, undefined);
});

test('фото: замена и каскад удаляют прежний бинарь на сервере; чужие ссылки не читаются', async () => {
  const f = fixture();
  await passTests(f);
  await f.upload({ kind: 'devices', code: 'H1' });
  const first = f.row().packing.photos.devices.H1.ref;
  assert.ok(await f.photos.get(first));
  await f.upload({ kind: 'devices', code: 'H1' });
  const second = f.row().packing.photos.devices.H1.ref;
  assert.notEqual(first, second);
  assert.equal(await f.photos.get(first), null, 'заменённый файл удалён');
  const blob = await f.api.getPackingPhoto(f.base({ ref: second, variant: 'file' }));
  assert.equal(blob.size, 1000);
  await assert.rejects(f.api.getPackingPhoto(f.base({ ref: 'photo-foreign' })), {
    code: 'NOT_FOUND',
  });
  await f.api.repeatFinalChecks(f.base());
  assert.equal(await f.photos.get(second), null, 'повтор проверок снял фото и удалил бинарь');
  assert.equal(f.photos.size(), 0);
});

test('фото: незавершённая загрузка не пишет в квартиру; неверный uploadId отклоняется', async () => {
  const f = fixture();
  await passTests(f);
  const before = f.state.revision;
  const staged = await f.api.stagePackingPhoto(
    f.base({
      kind: 'devices',
      code: 'H1',
      file: new Blob(['x'], { type: 'image/jpeg' }),
      takenAt: f.at(),
    }),
  );
  assert.equal(f.state.revision, before, 'stage не меняет ревизию');
  assert.equal(f.row().packing?.photos?.devices?.H1 ?? null, null);
  await assert.rejects(
    f.api.attachPackingPhoto(f.base({ kind: 'devices', code: 'S1', uploadId: staged.uploadId })),
    { reason: 'PHOTO_UPLOAD' },
  );
  await assert.rejects(
    f.api.stagePackingPhoto(
      f.base({ kind: 'devices', code: 'H1', file: new Blob(['x'], { type: 'text/plain' }) }),
    ),
    { reason: 'NOT_IMAGE' },
  );
  await assert.rejects(f.api.stagePackingPhoto(f.base({ kind: 'box', file: { ref: 'x' } })), {
    reason: 'PHOTO_FILE',
  });
});

test('фото без хранилища (нет контракта загрузки) — честный отказ', async () => {
  const api = createAssemblyFinishMethods({
    read: () => finishDemoState(),
    save: () => {},
    ApiError,
  });
  await assert.rejects(api.stagePackingPhoto({ kind: 'box', file: new Blob(['x']) }), {
    reason: 'CAPABILITY_UNAVAILABLE',
  });
});

test('квартира у жильца / передана: все команды отказывают до записи', async () => {
  for (const flag of ['resident', 'shipped']) {
    const f = fixture();
    await passTests(f);
    f.row()[flag] = true;
    const before = JSON.stringify(f.state);
    const sig = f.view().packing?.signature;
    for (const call of [
      () => f.api.setPackingCheck(f.base({ key: 'pack0', value: true })),
      () => f.api.buildKitDocument(f.base({ signature: sig })),
      () => f.api.downloadSealPdf(f.base({ signature: sig })),
      () => f.api.repeatFinalChecks(f.base()),
      () => f.api.setFinalCount(f.base({ value: '3' })),
      () =>
        f.api.stagePackingPhoto(
          f.base({ kind: 'box', file: new Blob(['x'], { type: 'image/jpeg' }), takenAt: f.at() }),
        ),
    ])
      await assert.rejects(call(), (e) => ['BLOCKED', 'CONFLICT', 'FORBIDDEN'].includes(e.code));
    assert.equal(JSON.stringify(f.state), before, flag);
    assert.equal(f.photos.size(), 0);
  }
});

test('assemblyCompletionBlocker: шаги → проверки → лишние; fail closed', async () => {
  const f = fixture();
  assert.equal(assemblyCompletionBlocker(null, f.state), 'STEPS_NOT_CONFIRMED');
  assert.equal(assemblyCompletionBlocker(f.row(), f.state), 'STEPS_NOT_CONFIRMED');
  await passTests(f);
  assert.equal(assemblyCompletionBlocker(f.row(), f.state), 'STEPS_NOT_CONFIRMED', 'нет упаковки');
  for (const p of f.view().packing.positions) await f.upload({ kind: 'devices', code: p.code });
  await f.api.setPackingCheck(f.base({ key: 'pack0', value: true }));
  await f.api.buildKitDocument(f.base({ signature: f.view().packing.signature }));
  await f.api.setPackingCheck(f.base({ key: 'pack1', value: true }));
  await f.upload({ kind: 'box' });
  await f.api.setPackingCheck(f.base({ key: 'pack3', value: true }));
  await f.api.downloadSealPdf(f.base({ signature: f.view().packing.signature }));
  await f.api.setPackingCheck(f.base({ key: 'sealreceived', value: true }));
  await f.api.setPackingCheck(f.base({ key: 'sealglue', value: true }));
  await f.upload({ kind: 'sealed' });
  assert.equal(assemblyCompletionBlocker(f.row(), f.state), '');
  // Сервис начат (поля startServiceWork): пломба снята, шаг «Упаковка» засчитывается только по
  // свидетельству настоящего писателя (completePacking + finishHistory packing→sealed).
  const started = (mutate = () => {}) => {
    const st = structuredClone(f.state);
    const r = st.rows.find((x) => x.id === 'a3');
    Object.assign(r, { sealed: false, started: true, paused: false, phase: '' });
    r.workCase = { kind: 'service', serviceId: 'SRV-1', status: 'В работе', workerId: r.worker };
    mutate(r, st);
    return assemblyCompletionBlocker(r, st, { request: { status: 'Работы начаты' } });
  };
  const tuple = (r, edit) =>
    (r.packing.artifacts.signature = JSON.stringify(
      edit(JSON.parse(r.packing.artifacts.signature)),
    ));
  const stamp = f.row().packing.done;
  const sealedAt = f.row().finishHistory.at(-1);
  assert.deepEqual(Object.keys(stamp).sort(), ['at', 'by']);
  assert.deepEqual(
    [sealedAt.from, sealedAt.to, sealedAt.actorId, sealedAt.at],
    ['packing', 'sealed', stamp.by, stamp.at],
  );
  assert.equal(started(), '', 'отметка писателя + история пломбы + readySnapshot');
  assert.equal(
    started((r) => {
      r.worker = 'w2';
      r.workCase.workerId = 'w2';
    }),
    '',
    'смена наладчика сервиса упаковку не снимает',
  );
  for (const [label, done] of [
    ['нет отметки', undefined],
    ['голый true', true],
    ['пустой объект', {}],
    ['без at', { by: stamp.by }],
    ['пустой by', { by: '', at: stamp.at }],
    ['by не строка', { by: 1, at: stamp.at }],
    ['at не дата', { by: stamp.by, at: 'вчера' }],
    ['отметка прежней пломбы', { by: stamp.by, at: new Date(T0).toISOString() }],
    ['отметка другого исполнителя', { by: 'w9', at: stamp.at }],
  ])
    assert.equal(
      started((r) => (r.packing.done = done)),
      'STEPS_NOT_CONFIRMED',
      label,
    );
  const blocked = {
    'нет записи packing→sealed': (r) => (r.finishHistory = r.finishHistory.slice(0, -1)),
    'новая пломба после этой отметки': (r) =>
      r.finishHistory.push({ ...sealedAt, at: new Date(T0 + 9e6).toISOString() }),
    'запись не из упаковки': (r) => (r.finishHistory.at(-1).from = 'tests'),
    'нет подписи': (r) => delete r.packing.artifacts.signature,
    'нет readySnapshot': (r) => delete r.readySnapshot,
    'readySnapshot другой пломбы': (r) => (r.readySnapshot.at = new Date(T0).toISOString()),
    'readySnapshot другой квартиры': (r) => (r.readySnapshot.rowId = 'a4'),
    'readySnapshot другого объекта': (r) => (r.readySnapshot.objectId = 'o2'),
    'пустая подпись': (r) => (r.packing.artifacts.signature = ''),
    'подпись не JSON': (r) => (r.packing.artifacts.signature = 'unrelated-synthetic-configuration'),
    'подпись не кортеж из 10': (r) => tuple(r, (t) => t.slice(0, 9)),
    'синтетическая конфигурация при неизменном live': (r) =>
      tuple(r, (t) => [{ id: 'synthetic', version: 1, obj: 'o1' }, ...t.slice(1)]),
    'подпись другого объекта': (r) => tuple(r, (t) => [{ ...t[0], obj: 'o2' }, ...t.slice(1)]),
    'подпись другой версии': (r) => tuple(r, (t) => [{ ...t[0], version: 99 }, ...t.slice(1)]),
    'подпись другого исполнителя': (r) => tuple(r, (t) => (t.splice(3, 1, 'w9'), t)),
    'подпись другой квартиры': (r) => tuple(r, (t) => (t.splice(4, 1, '999'), t)),
    'подпись другого этажа': (r) => tuple(r, (t) => (t.splice(5, 1, 99), t)),
    'подпись другой секции': (r) => tuple(r, (t) => (t.splice(6, 1, 99), t)),
    'документ другого шаблона': (r) => (r.packing.artifacts.document.layoutKey = 'tX|1'),
    'PDF пломбы не той записи': (r) =>
      (r.packing.artifacts.sealPdf = { ...r.packing.artifacts.sealPdf, by: 'w9' }),
    'нет записи журнала step-packing': (r) =>
      (r.finishJournal = r.finishJournal.filter((x) => x.key !== 'step-packing')),
    'журнал step-packing другого времени': (r) =>
      (r.finishJournal = r.finishJournal.map((x) =>
        x.key === 'step-packing' ? { ...x, at: new Date(T0).toISOString() } : x,
      )),
    'readySnapshot не schema 1': (r) => (r.readySnapshot.schema = 2),
    'замена устройства без переподтверждения': (r) => (r.bound = { ...r.bound, S1: 'dev-s1-new' }),
    'изменён план проверок': (r) => (r.snapshot.engineerChecks = []),
    'сброс итоговых проверок в сервисе (invalidateFinish)': (r) => invalidateFinish(r),
    'упаковка удалена': (r) => delete r.packing,
  };
  for (const [label, mutate] of Object.entries(blocked))
    assert.equal(started(mutate), 'STEPS_NOT_CONFIRMED', label);
  // Подпись исходной пломбы с текущим составом не сравнивается (эталон: в serviceWork шаг
  // «Упаковка» сохраняется); данные строки, не входящие в шаги, на завершение не влияют.
  const { seal, sealPdf, document } = f.row().packing.artifacts;
  assert.ok([seal, sealPdf, document].every(Boolean), 'артефакты настоящего писателя на месте');
  // Сохранённая подпись сверяется с историей, не с live: изменения строки вне шагов — ''.
  assert.equal(
    started((r) => (r.number = '9999')),
    '',
    'live-номер не сравнивается',
  );
  // Legacy: без row.snapshot шаблон из каталога, readySnapshot.template '' — версию не сверяем.
  const legacy = (mutate = () => {}) =>
    started((r) => {
      r.readySnapshot.template = '';
      r.readySnapshot.version = '77';
      mutate(r);
    });
  assert.equal(legacy(), '', 'legacy без шаблона в снимке: версия — недостаточно данных');
  assert.equal(
    legacy((r) => tuple(r, (t) => [{ ...t[0], obj: 'o2' }, ...t.slice(1)])),
    'STEPS_NOT_CONFIRMED',
    'legacy: подменённый obj',
  );
  assert.equal(
    started((r) => (r.floor = String(Number(r.floor || 0) + 1))),
    '',
  );
  // Предикат только читает: исходный снимок готовности не меняется.
  const before = JSON.stringify(f.row().readySnapshot);
  let snap;
  started((r) => (snap = r));
  assert.equal(JSON.stringify(snap.readySnapshot), before);
  assert.equal(
    started((r) => (r.pairingExtras = [{ id: 'x' }])),
    'EXTRA_DEVICES',
  );
  // Непройденная проверка: запрет (как и при пломбе ниже — шаг «Проверка комплекта» не готов).
  assert.notEqual(
    started((r) => {
      r.finalChecks.results.failures = {
        final_restore: { ...r.finalChecks.results.checks.final_restore, detail: 'нет' },
      };
    }),
    '',
  );
  // Обычная пломба: без изменений.
  assert.equal(f.row().sealed, true);
  const extra = structuredClone(f.state);
  extra.rows.find((r) => r.id === 'a3').pairingExtras = [{ id: 'x' }];
  assert.equal(
    assemblyCompletionBlocker(
      extra.rows.find((r) => r.id === 'a3'),
      extra,
      { request: { startedAt: 'x' } },
    ),
    'EXTRA_DEVICES',
  );
  const failed = structuredClone(f.state);
  const fr = failed.rows.find((r) => r.id === 'a3');
  fr.finalChecks.results.failures = {
    final_restore: { ...fr.finalChecks.results.checks.final_restore, detail: 'нет' },
  };
  assert.notEqual(assemblyCompletionBlocker(fr, failed), '');
});

async function sealA3(f) {
  await passTests(f);
  for (const p of f.view().packing.positions) await f.upload({ kind: 'devices', code: p.code });
  await f.api.setPackingCheck(f.base({ key: 'pack0', value: true }));
  await f.api.buildKitDocument(f.base({ signature: f.view().packing.signature }));
  await f.api.setPackingCheck(f.base({ key: 'pack1', value: true }));
  await f.upload({ kind: 'box' });
  await f.api.setPackingCheck(f.base({ key: 'pack3', value: true }));
  await f.api.downloadSealPdf(f.base({ signature: f.view().packing.signature }));
  await f.api.setPackingCheck(f.base({ key: 'sealreceived', value: true }));
  await f.api.setPackingCheck(f.base({ key: 'sealglue', value: true }));
  await f.upload({ kind: 'sealed' });
  assert.equal(f.row().sealed, true);
}

/** Поля startServiceWork (service-api) поверх состояния после настоящей пломбы. */
function serviceStarted(state) {
  const st = structuredClone(state);
  const r = st.rows.find((x) => x.id === 'a3');
  Object.assign(r, { sealed: false, started: true, paused: false, phase: '', shipped: true });
  r.workCase = { kind: 'service', serviceId: 'SRV-1', status: 'В работе', workerId: r.worker };
  st.services = [
    { id: 'SRV-1', kind: 'request', apt: 'a3', status: 'Работы начаты', worker: r.worker },
  ];
  return st;
}

test('assemblyCompletionBlocker: шаги → непройденные проверки → недостающие подтверждения → лишние', async () => {
  const f = fixture();
  await sealA3(f);
  const svc = serviceStarted(f.state);
  const a3 = (st) => st.rows.find((x) => x.id === 'a3');
  const ready = JSON.stringify(a3(svc).readySnapshot);
  const witnessAt = Date.parse(a3(svc).finishHistory.find((x) => x.to === 'packing').at);
  const blocker = (st) => {
    const before = JSON.stringify(st);
    const out = assemblyCompletionBlocker(a3(st), st, { request: { status: 'Работы начаты' } });
    assert.equal(JSON.stringify(st), before, 'предикат не меняет состояние');
    return out;
  };
  assert.equal(blocker(svc), '');

  // Настоящая команда провала после отгрузки (G6, assembly_flow): load() пускает отгруженную
  // квартиру только в едином серверном контексте сервиса (serviceAssemblyContext). Дальше —
  // правила этапа эталона: пока steps.tests не снят, «Проверка» не активна (flowFinalAllowed);
  // после invalidateFinish — только по порядку строк. Отказы не меняют состояние.
  const g = fixture({ state: structuredClone(svc) });
  const rows = g.view().tests.rows;
  const key = rows.at(-1).key;
  const reopened = (() => {
    const x = structuredClone(svc);
    invalidateFinish(a3(x));
    return x;
  })();
  for (const [st, k, message] of [
    [svc, key, 'Этап проверки комплекта сейчас недоступен'],
    [reopened, key, 'Сначала подтвердите предыдущие проверки'],
  ]) {
    const h = fixture({ state: structuredClone(st) });
    const frozen = JSON.stringify(h.state);
    await assert.rejects(h.api.failFinalCheck(h.base({ key: k, detail: 'нет' })), {
      code: 'BLOCKED',
      message,
    });
    assert.equal(JSON.stringify(h.state), frozen);
  }
  {
    // Реальный провал первой строки после инвалидации — команда исполняется, завершение
    // сервиса блокируется (не '').
    const h = fixture({ state: structuredClone(reopened) });
    await h.api.failFinalCheck(h.base({ key: rows[0].key, detail: 'нет' }));
    assert.equal(blocker(h.state), 'CHECKS_FAILED');
  }

  // Сохранённый провал канонической структуры (чистая failFinalCheck: clearFrom + failures)
  // при засвидетельствованном и не инвалидированном этапе.
  // Структура записи — от настоящей чистой failFinalCheck (clearFrom + failures); командами
  // после отгрузки она не создаётся (см. выше), т. е. это сохранённые/перенесённые данные.
  const failedAt = (st, at) => {
    const r = a3(st);
    const kit = finishKit(st, r);
    const out = failFinalCheck(kit, currentResults(r, kit), key, 'нет реакции', {
      actor: 'w1',
      now: new Date(at).toISOString(),
      active: true,
    });
    r.finalChecks = { ...r.finalChecks, results: out.results };
    return st;
  };
  const failed = () => failedAt(structuredClone(svc), witnessAt + 1000);
  assert.equal(blocker(failed()), 'CHECKS_FAILED');
  // Пересечения.
  const both = failed();
  a3(both).pairingExtras = [{ id: 'x' }];
  assert.equal(blocker(both), 'CHECKS_FAILED', 'провал важнее лишних');
  const invalidated = failed();
  invalidateFinish(a3(invalidated));
  assert.equal(blocker(invalidated), 'STEPS_NOT_CONFIRMED', 'инвалидация важнее провала');
  const noHeads = failed();
  a3(noHeads).headStageHistory = [];
  assert.equal(blocker(noHeads), 'STEPS_NOT_CONFIRMED', 'нет шага важнее провала');
  const rolledBack = failed();
  a3(rolledBack).phase = 'tests';
  assert.equal(blocker(rolledBack), 'STEPS_NOT_CONFIRMED', 'откат фазы — этап не текущий');
  const otherContext = failed();
  a3(otherContext).finalChecks.contextToken = 'other';
  assert.equal(blocker(otherContext), 'STEPS_NOT_CONFIRMED');
  const noPacking = failed();
  delete a3(noPacking).packing;
  assert.equal(blocker(noPacking), 'STEPS_NOT_CONFIRMED');
  // Снятое подтверждение без провала — шаги, не проверки.
  const unchecked = structuredClone(svc);
  delete a3(unchecked).finalChecks.results.checks[key];
  assert.equal(blocker(unchecked), 'STEPS_NOT_CONFIRMED');
  const extras = structuredClone(svc);
  a3(extras).pairingExtras = [{ id: 'x' }];
  assert.equal(blocker(extras), 'EXTRA_DEVICES');

  assert.equal(JSON.stringify(a3(svc).readySnapshot), ready);
});

test('права наладчика по справочнику, а не по основной роли (rp2 = РП + наладчик)', async () => {
  const row = { id: 'a3', obj: 'o1' };
  const people = (p) => ({ people: [{ id: 'w1', active: true, objects: ['o1'], ...p }] });
  assert.equal(canWork(people({ roles: ['rp', 'tech'] }), row, 'w1', 'rp'), true);
  assert.equal(canWork(people({ roles: ['rp'] }), row, 'w1', 'rp'), false);
  assert.equal(canWork(people({ roles: ['tech'], active: false }), row, 'w1', 'tech'), false);
  assert.equal(canWork(people({ roles: ['tech'], objects: ['o2'] }), row, 'w1', 'tech'), false);
  assert.equal(canWork(people({ roles: ['tech', 'manager'] }), row, 'w1', 'tech'), false);
  assert.equal(canWork(people({ roles: ['tech'] }), row, 'w1', 'dev'), false);
  assert.equal(canWork(people({ roles: ['tech'] }), row, 'w2', 'tech'), false);
  assert.equal(canWork(people({ roles: ['tech'] }), row, 'w1', 'engineer'), false);

  const state = finishDemoState();
  state.people = [{ id: 'w1', active: true, roles: ['rp', 'tech'], objects: ['o1'] }];
  state.rows.find((r) => r.id === 'a3').obj = 'o1';
  const f = fixture({ state });
  await f.api.setFinalCount(f.base({ role: 'rp', value: '3' }));
  assert.equal(f.row().finalChecks.results.finalCount, '3');
  f.state.people[0].roles = ['rp'];
  await assert.rejects(f.api.setFinalCount(f.base({ role: 'rp', value: '2' })), {
    code: 'FORBIDDEN',
  });
});

test('чтение фото: только наладчик квартиры и не у жильца, до чтения бинаря', async () => {
  const f = fixture();
  await passTests(f);
  await f.upload({ kind: 'devices', code: 'H1' });
  const ref = f.row().packing.photos.devices.H1.ref;
  await assert.rejects(f.api.getPackingPhoto(f.base({ actorId: 'w2', ref })), {
    code: 'FORBIDDEN',
  });
  f.row().resident = true;
  await assert.rejects(f.api.getPackingPhoto(f.base({ ref })), { reason: 'RESIDENT' });
});

test('invalidateFinish в сервисе сохраняет упаковку (flowInvalidate сервисной ветки)', () => {
  const row = { finalChecks: {}, packing: { done: true }, workCase: { status: 'В работе' } };
  invalidateFinish(row);
  assert.equal(row.finalChecks, undefined);
  assert.deepEqual(row.packing, { done: true });
});

test('долгая операция УД этой квартиры блокирует команды финиша без записи', async () => {
  const f = fixture();
  f.row().deviceOperation = { id: 'op1', status: 'running' };
  const before = JSON.stringify(f.state);
  await assert.rejects(f.api.setFinalCount(f.base({ value: '3' })), {
    reason: 'DEVICE_OPERATION',
  });
  assert.equal(JSON.stringify(f.state), before);
});
