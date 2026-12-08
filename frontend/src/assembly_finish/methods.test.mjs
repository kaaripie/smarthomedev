import test from 'node:test';
import assert from 'node:assert/strict';
import { canWork, createAssemblyFinishMethods, demoScenarioRunner } from './methods.mjs';
import { assemblyFinishView, invalidateFinish } from './projection.mjs';
import { finishDemoState, T0 } from './test-fixtures.mjs';
import { createMemoryPhotoBlobs } from './photo-blobs.mjs';
import { assemblyCompletionBlocker } from './completion.mjs';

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
  await f.api.repeatFinalChecks(f.base());
  assert.equal(f.row().phase, 'tests');
  assert.deepEqual(f.row().packing.photos.devices, {});
  assert.equal(f.view().tests.confirmed, 0);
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
