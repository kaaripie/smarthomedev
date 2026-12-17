import test from 'node:test';
import assert from 'node:assert/strict';
import { initialRegistryState } from '../demo/initial-state.ts';
import { validateRegistry } from './http-application.ts';
import { devicePairingDemoState } from '../demo/device-pairing-demo.ts';
import {
  EXTERNAL_ROW_FIELDS,
  RESIDENT_ROW_FIELDS,
  externalKitFilter,
  projectRegistryRow,
  registryRowAllowed,
} from './registry-row-contract.ts';
import { createDemoApplicationApi } from '../demo/application-api.ts';
import { buildApartmentReport, reportBytes, reportRow } from '../registry/report.ts';
import { readZip } from '../registry/zip-reader.ts';
import { filterRegistryRows } from '../registry-view.ts';

// Контракт строки реестра по стороне и типу состояния: внешний реестр застройщика
// (dev/manager) и архивная строка «У жителя» — allowlist, без живого состояния приборов,
// токенов операций, идентификаторов сессий и производственной истории. Sentinel-значения
// кладутся во все известные внутренние поля и в неизвестное будущее поле.
const KEY = 'smarthome-sdds-registry-v1';
const SENTINEL = 'SENTINEL-LEAK';

function poison(row, tag, catalog) {
  const templates = catalog.filter((tpl) => tpl.obj === row.obj && tpl.published);
  const s = `${SENTINEL}-${tag}`;
  Object.assign(row, {
    bound: { S1: `${s}-bound` },
    deviceBindings: [{ code: 'S1', sn: `${s}-sn`, deviceId: `${s}-device` }],
    pairingHistory: [{ at: '2026-11-01T10:00:00Z', deviceId: `${s}-pairing` }],
    pairingExtras: [{ deviceId: `${s}-extra` }],
    deviceChecks: { S1: { online: `${s}-check` } },
    deviceOperation: { id: `${s}-op`, operationId: `${s}-opid`, status: 'unknown' },
    deviceSettingsApplied: { S1: { deviceId: `${s}-applied`, hash: 'h' } },
    deviceEvidence: { S1: `${s}-evidence` },
    headBindings: { H1: { deviceId: `${s}-head` } },
    headBindingFlow: { token: `${s}-flow` },
    headIdentityChecks: { H1: `${s}-identity` },
    headMarkings: { H1: `${s}-marking` },
    headServiceAccounts: { H1: `${s}-account` },
    workSessionHistory: [{ sessionId: `${s}-session` }],
    finishHistory: [{ by: `${s}-finish` }],
    finishJournal: [{ by: `${s}-journal` }],
    assignmentHistory: [{ by: `${s}-assign` }],
    readySnapshot: { devices: [{ sn: `${s}-ready-sn` }] },
    handoffReceipt: { token: `${s}-receipt` },
    residentAccount: { phone: `${s}-phone` },
    residentInvitation: { navToken: `${s}-nav` },
    uiTokens: { token: `${s}-ui` },
    sessionId: `${s}-sid`,
    href: `https://example.invalid/${s}`,
    internalFutureField: `${s}-future`,
    templateState: { key: 'current', label: 'Актуальна', nested: { secret: `${s}-ts` } },
    workCase: {
      id: `wc-tw-${tag}`,
      obj: row.obj,
      rowId: row.id,
      workId: `tw-${tag}`,
      kind: 'service',
      status: 'На подтверждении',
      serviceId: `${s}-service-id`,
      requiresRepack: false,
      history: [{ comment: `${s}-wc-history` }],
    },
    changeWork: {
      id: `tw-${tag}`,
      kind: 'update',
      status: 'Назначена',
      // Полные снимки шаблонов (как пишет template-versions) с внутренней пометкой.
      source: { ...structuredClone(templates[0]), internalNote: `${s}-source` },
      target: { ...structuredClone(templates[0]), internalNote: `${s}-target` },
    },
  });
}

async function setup() {
  const state = initialRegistryState();
  const resident = state.rows.find((row) => row.resident && row.obj === 'o1');
  const shipped = state.rows.find((row) => row.shipped && !row.resident && row.obj === 'o1');
  assert.ok(resident && shipped, 'в seed есть строки «У жителя» и «У застройщика»');
  poison(resident, 'resident', state.templates);
  poison(shipped, 'shipped', state.templates);
  const data = new Map([[KEY, JSON.stringify(state)]]);
  const storage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  };
  return { api: createDemoApplicationApi(storage), resident, shipped, raw: state };
}

const noSentinel = (value, where) => {
  const json = JSON.stringify(value);
  assert.equal(
    json.includes(SENTINEL),
    false,
    `${where}: ${json.slice(json.indexOf(SENTINEL) - 80, json.indexOf(SENTINEL) + 60)}`,
  );
};

// Тело HTTP-ответа. Рабочие строки интегратора в демо без uiTokens (отдельный контракт
// UC-06), поэтому у них, как в device-telemetry-dto.test, снимаются шаблоны; строки
// внешнего реестра и «У жителя» проверяются как есть.
const httpBody = (dto) => ({
  ...structuredClone(dto),
  rows: dto.rows.map((row) =>
    ['dev', 'manager'].includes(dto.session.role) || row.resident
      ? structuredClone(row)
      : { ...structuredClone(row), snapshot: undefined, tpl: null },
  ),
});

for (const actorId of ['dev', 'manager']) {
  test(`registry DTO ${actorId}: rows follow the external allowlist, no sentinel`, async () => {
    const { api, shipped, resident, raw } = await setup();
    const tpl = raw.templates.find((item) => item.obj === 'o1' && item.published);
    const [templateName, templateVersion] = [tpl.name, tpl.version];
    await api.switchDemoAccount({ actorId });
    const dto = await api.getRegistry({ objectId: 'o1' });
    assert.ok(dto.rows.length > 0 && dto.rows.every((row) => row.shipped === true));
    noSentinel(dto.rows, `${actorId} rows`);
    noSentinel(dto, `${actorId} DTO`);
    for (const row of dto.rows) {
      for (const key of Object.keys(row))
        assert.ok(Object.hasOwn(EXTERNAL_ROW_FIELDS, key), `${actorId}: лишнее поле ${key}`);
      // Живое состояние и снимок шаблона внешнему реестру не положены.
      for (const key of ['sealed', 'snapshot', 'started', 'paused', 'phase'])
        assert.equal(row[key], undefined, `${actorId}: ${key}`);
      assert.ok(registryRowAllowed(row, { external: true }));
    }
    // Нужное внешнему реестру сохранено (v8.12: колонки, вкладки, карточка).
    const s = dto.rows.find((row) => row.id === shipped.id);
    assert.equal(s.number, shipped.number);
    assert.equal(s.shipped, true);
    assert.equal(typeof s.kitLabel, 'string');
    assert.equal(typeof s.deliveryLabel, 'string');
    assert.equal(typeof s.workerLabel, 'string');
    assert.deepEqual(s.workCase, {
      id: 'wc-tw-shipped',
      kind: 'service',
      workId: `tw-shipped`,
      status: 'На подтверждении',
    });
    // Работ по изменению нет (Р-133): старое поле строки во внешний DTO не попадает.
    assert.equal(s.changeWork, undefined);
    assert.equal(s.templateState.version, templateVersion);
    assert.equal(typeof templateName, 'string');
    // Состояние шаблона — серверная проекция (key/label/…), вложенные данные отброшены.
    assert.equal(typeof s.templateState.key, 'string');
    assert.ok(Object.values(s.templateState).every((v) => v === null || typeof v !== 'object'));
    const r = dto.rows.find((row) => row.id === resident.id);
    assert.equal(r.resident, true);
    assert.equal(Number.isInteger(r.physicalCount) && Number.isInteger(r.logicalCount), true);
    assert.doesNotThrow(() => validateRegistry(httpBody(dto), { role: actorId }));
  });
}

test('registry DTO integrator: resident row is an archive projection, live rows stay live', async () => {
  const { api, resident, shipped, raw } = await setup();
  for (const actorId of ['rp', 'admin', 'engineer', 'w1']) {
    await api.switchDemoAccount({ actorId });
    const dto = await api.getRegistry({ objectId: 'o1' });
    const r = dto.rows.find((row) => row.id === resident.id);
    noSentinel(r, `${actorId} resident row`);
    for (const key of Object.keys(r))
      assert.ok(Object.hasOwn(RESIDENT_ROW_FIELDS, key), `${actorId}: лишнее поле ${key}`);
    // Реквизиты передачи и состав для отчёта v8.12 сохранены.
    assert.equal(r.shipdate, resident.shipdate);
    assert.equal(r.basis, resident.basis);
    assert.equal('problem' in r, false);
    assert.equal(r.resident, true);
    assert.deepEqual(r.workCase, {
      id: `wc-tw-resident`,
      kind: 'service',
      workId: `tw-resident`,
      status: 'На подтверждении',
    });
    // Строка интегратора вне «У жителя» — рабочая: экраны сборки читают её состояние.
    const live = dto.rows.find((row) => row.id === shipped.id);
    assert.equal(live.bound.S1, `${SENTINEL}-shipped-bound`);
    assert.doesNotThrow(() => validateRegistry(httpBody(dto), dto.session), actorId);
  }
  // Счётчики состава как у v8.12 (из конфигурации строки), хотя снимок не уходит.
  await api.switchDemoAccount({ actorId: 'rp' });
  const dto = await api.getRegistry({ objectId: 'o1' });
  const r = dto.rows.find((row) => row.id === resident.id);
  assert.equal(r.snapshot, undefined);
  const object = { id: 'o1', name: 'Объект' };
  const before = reportRow(
    raw.rows.find((row) => row.id === resident.id),
    {
      object,
      stamp: 'x',
      templates: raw.templates,
    },
  );
  const after = reportRow(r, { object, stamp: 'x', templates: dto.templates });
  assert.deepEqual(after.slice(-2), before.slice(-2));
});

test('XLSX report from projected rows carries no hidden data', async () => {
  const { api } = await setup();
  for (const actorId of ['rp', 'dev']) {
    await api.switchDemoAccount({ actorId });
    const dto = await api.getRegistry({ objectId: 'o1' });
    const report = buildApartmentReport({
      rows: dto.rows,
      object: { id: 'o1', name: dto.objectInfo.name },
      stages: dto.stages,
      templates: dto.templates,
      workers: dto.workers,
      now: new Date('2026-12-08T19:00:00Z'),
      offsetMinutes: 180,
    });
    noSentinel(report.sheets, `${actorId} sheets`);
    const text = [...readZip(reportBytes(report)).values()].join('\n');
    assert.ok(text.includes('Квартиры'), 'книга распакована');
    assert.equal(text.includes(SENTINEL), false, `${actorId}: sentinel в XLSX`);
  }
});

test('projection is idempotent and the guard accepts exactly its output', () => {
  const state = initialRegistryState();
  for (const row of state.rows) {
    poison(row, row.id, state.templates);
    for (const external of [false, true]) {
      const once = projectRegistryRow(row, { external, templates: state.templates });
      if (!external && !row.resident) {
        assert.equal(once, row, 'рабочая строка интегратора без изменений');
        continue;
      }
      noSentinel(once, `${row.id} external=${external}`);
      assert.deepEqual(projectRegistryRow(once, { external, templates: [] }), once);
      assert.ok(registryRowAllowed(once, { external }));
    }
  }
});

test('HTTP registry guard: hidden row data fails closed for external side and resident rows', async () => {
  const { api, resident, shipped } = await setup();
  const forbidden = [
    ['bound', { S1: 'DEV-1' }],
    ['deviceBindings', [{ sn: 'SN-1' }]],
    ['pairingHistory', [{ deviceId: 'DEV-1' }]],
    ['deviceChecks', { S1: { online: true } }],
    ['deviceOperation', { id: 'op', status: 'unknown' }],
    ['headBindingFlow', { token: 't' }],
    ['workSessionHistory', [{ sessionId: 's' }]],
    ['readySnapshot', { devices: [] }],
    ['handoffReceipt', { token: 't' }],
    ['residentAccount', { phone: '+7' }],
    ['uiTokens', { a: 1 }],
    ['sessionId', 'sid'],
    ['internalFutureField', 'x'],
  ];
  const nested = [
    (row) => (row.workCase = { kind: 'service', status: 'x', serviceId: 'srv' }),
    (row) =>
      (row.changeWork = { kind: 'update', target: { name: 'T', version: 1, positions: [] } }),
    (row) => (row.templateState = { key: 'current', label: 'x', extra: { a: 1 } }),
    (row) => (row.layoutNotices = [{ kind: 'updated', title: 't', extra: { a: 1 } }]),
    (row) => (row.service = { id: 'SRV-1', status: 'x', comments: ['c'] }),
    (row) => (row.resident = { account: 'a' }),
  ];
  const cases = [
    ['dev', shipped.id],
    ['manager', resident.id],
    ['rp', resident.id],
  ];
  for (const [actorId, rowId] of cases) {
    await api.switchDemoAccount({ actorId });
    const dto = await api.getRegistry({ objectId: 'o1' });
    const role = dto.session.role;
    assert.doesNotThrow(() => validateRegistry(httpBody(dto), { role }));
    const reject = (mutate, label) => {
      const body = httpBody(dto);
      mutate(body.rows.find((row) => row.id === rowId));
      assert.throws(
        () => validateRegistry(body, { role }),
        { code: 'CONTRACT' },
        `${role}: ${label}`,
      );
    };
    for (const [key, value] of forbidden) reject((row) => (row[key] = value), key);
    nested.forEach((mutate, index) => reject(mutate, `nested ${index}`));
  }
  // Внешней стороне не положены живые признаки и снимок; атрибуты отчёта — только подписи.
  await api.switchDemoAccount({ actorId: 'dev' });
  const dev = await api.getRegistry({ objectId: 'o1' });
  const devCases = [
    ['snapshot', { positions: [] }],
    ['sealed', true],
    ['started', true],
    ['shipdate', { at: 'x' }],
    ['basis', ['x']],
    ['attentionReasons', [{ deviceId: 'DEV-1' }]],
    ['workflow', { failures: { S1: { detail: 'x', deviceId: 'DEV-1' } } }],
  ];
  for (const [key, value] of devCases) {
    const body = httpBody(dev);
    body.rows[0][key] = value;
    assert.throws(() => validateRegistry(body, { role: 'dev' }), { code: 'CONTRACT' }, key);
  }
});

// v8.12 saveApartmentReport общий для сторон: строка застройщика в XLSX совпадает со строкой
// интегратора по той же квартире во всех 24 колонках (пустые ячейки из-за проекции — не parity).
test('XLSX parity: developer/manager report rows equal integrator rows for shipped apartments', async () => {
  const state = initialRegistryState();
  // Причины внимания у отгруженных строк (в seed их нет): провал канала и проваленная проверка.
  state.rows.find((row) => row.id === 'a9').deviceFailures = {
    'S1~1': { observed: 'Не реагирует выключатель S1 после установки.' },
  };
  state.rows.find((row) => row.id === 'a6').workflow = {
    failures: { S1: { detail: 'нет ответа', deviceId: 'SENTINEL-LEAK-wf' } },
  };
  const data = new Map([[KEY, JSON.stringify(state)]]);
  const api = createDemoApplicationApi({
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  });
  const sheet = async (actorId) => {
    await api.switchDemoAccount({ actorId });
    const dto = await api.getRegistry({ objectId: 'o1' });
    const report = buildApartmentReport({
      rows: dto.rows,
      object: { id: dto.objectId, name: dto.objectLabel },
      stages: dto.stages,
      templates: dto.templates,
      workers: dto.workers,
      now: new Date('2026-12-08T19:00:00Z'),
      offsetMinutes: 180,
    });
    return new Map(report.sheets[0].rows.slice(1).map((row) => [row[4], row]));
  };
  const integrator = await sheet('rp');
  const shipped = state.rows.filter((row) => row.obj === 'o1' && row.shipped);
  assert.ok(shipped.some((row) => row.resident) && shipped.some((row) => !row.resident));
  for (const actorId of ['dev', 'manager']) {
    const external = await sheet(actorId);
    assert.deepEqual([...external.keys()].sort(), shipped.map((row) => row.number).sort());
    for (const [number, row] of external)
      assert.deepEqual(row, integrator.get(number), `${actorId}: квартира ${number}`);
  }
  // Конкретные значения эталонных колонок v8.12 у застройщика (не пустые из-за проекции).
  const dev = await sheet('dev');
  const at = (id) => dev.get(state.rows.find((row) => row.id === id).number);
  for (const id of ['a6', 'a7', 'a9']) {
    const source = state.rows.find((row) => row.id === id);
    assert.equal(at(id)[18], source.shipdate, `${id}: дата отгрузки`);
    assert.equal(at(id)[19], source.basis, `${id}: основание`);
  }
  assert.deepEqual(at('a9').slice(9, 11), ['Сервис', 'У застройщика']);
  assert.deepEqual(at('a9').slice(20, 22), [
    'Да',
    'Не пройдена проверка S1 · канал 1: Не реагирует выключатель S1 после установки.',
  ]);
  assert.deepEqual(at('a6').slice(20, 22), ['Да', 'Не пройдена проверка S1: нет ответа']);
  assert.equal(at('a7')[10], 'У жителя');
  assert.equal(JSON.stringify([...dev.values()]).includes('SENTINEL'), false);
});

// Вложенные объекты — по явной схеме: неизвестный ключ (даже строка) не проходит ни в
// проекцию, ни через HTTP guard; null в известных полях (version: null) допустим.
test('nested allowlist: unknown scalar keys in templateState/layoutNotices are dropped and rejected', async () => {
  const state = initialRegistryState();
  const resident = state.rows.find((row) => row.resident);
  const shipped = state.rows.find((row) => row.shipped && !row.resident);
  for (const row of [resident, shipped]) {
    const poisoned = {
      ...row,
      templateState: {
        key: 'none',
        label: 'Не назначен',
        version: null,
        pendingVersion: null,
        continuation: null,
        reason: '',
        blocksFinalization: false,
        leakToken: `${SENTINEL}-ts-scalar`,
      },
      layoutNotices: [
        { kind: 'pending', title: 't', text: 'x', rowId: row.id, email: `${SENTINEL}-ln` },
      ],
      service: { id: 'SRV-1', status: 'Открыто', worker: null, author: `${SENTINEL}-srv` },
    };
    for (const external of [true, false]) {
      if (!external && !row.resident) continue;
      const out = projectRegistryRow(poisoned, { external, templates: state.templates });
      noSentinel(out, `${row.id} external=${external}`);
      assert.equal(out.templateState.version, null);
      assert.equal(out.service.worker, null);
      assert.ok(registryRowAllowed(out, { external }), 'null в известных полях допустим');
    }
  }
  const { api } = await setup();
  for (const [actorId, pick] of [
    ['dev', (rows) => rows[0]],
    ['rp', (rows) => rows.find((row) => row.resident)],
  ]) {
    await api.switchDemoAccount({ actorId });
    const dto = await api.getRegistry({ objectId: 'o1' });
    const mutations = [
      (row) => (row.templateState = { ...row.templateState, leakToken: 'x' }),
      (row) => (row.layoutNotices = [{ kind: 'pending', title: 't', text: 'x', email: 'x' }]),
      (row) => (row.changeWork = { kind: 'update', status: 's', target: { name: 'n', id: 't1' } }),
      (row) => (row.workCase = { kind: 'service', status: 's', comment: 'x' }),
      (row) => (row.service = { id: 'SRV-1', status: 's', author: 'x' }),
    ];
    for (const [index, mutate] of mutations.entries()) {
      const body = httpBody(dto);
      mutate(pick(body.rows));
      assert.throws(
        () => validateRegistry(body, dto.session),
        { code: 'CONTRACT' },
        `${actorId}: ${index}`,
      );
    }
  }
});

// Смешанный ответ интегратора: рабочие поиск/долг остаются у своей (duty) строки, карты по
// строке «У жителя» очищаются в демо и отклоняются по HTTP; архивной строке uiTokens не нужны.
test('mixed duty + archive response: telemetry maps only for duty rows', async () => {
  const state = devicePairingDemoState(5);
  const archive = state.rows.find((row) => row.resident && row.obj === 'o1');
  const duty = state.rows.find((row) => row.id === 'a3');
  assert.ok(archive && duty && !duty.resident);
  archive.bound = { ...(archive.bound || {}), S2: `${SENTINEL}-archive-dev` };
  duty.bound = { ...(duty.bound || {}), S2: 'DEV-DUTY-S2' };
  state.deviceSettingsUnknown = {
    [archive.bound.S2]: { rowId: archive.id, code: 'S2', operationId: 'op-a', actorId: 'w1' },
    'DEV-DUTY-S2': { rowId: duty.id, code: 'S2', operationId: 'op-d', actorId: 'w1' },
  };
  state.pairingSearches = {
    o1: { id: `${SENTINEL}-search`, obj: 'o1', rowId: archive.id, head: 'H1', active: true },
  };
  const data = new Map([[KEY, JSON.stringify(state)]]);
  const api = createDemoApplicationApi({
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  });
  await api.switchDemoAccount({ actorId: 'rp' });
  const dto = await api.getRegistry({ objectId: 'o1' });
  assert.deepEqual(dto.settingsDebts, {
    [duty.id]: { S2: { status: 'unresolved', deviceId: 'DEV-DUTY-S2' } },
  });
  assert.deepEqual(dto.pairingSearches, {}, 'поиск по архивной строке не отдаётся');
  noSentinel(dto, 'DTO интегратора');
  const body = () => httpBody(dto);
  assert.doesNotThrow(() => validateRegistry(body(), dto.session));
  // Архивная строка с шаблоном проверяется как есть (без снятия tpl) — uiTokens не требуются.
  assert.ok(body().rows.find((row) => row.id === archive.id).tpl);
  const withSearch = body();
  withSearch.pairingSearches = {
    o1: { id: 'ps', obj: 'o1', rowId: archive.id, head: 'H1', active: true },
  };
  assert.throws(() => validateRegistry(withSearch, dto.session), { code: 'CONTRACT' });
  const withDebt = body();
  withDebt.settingsDebts = { ...withDebt.settingsDebts, [archive.id]: {} };
  assert.throws(() => validateRegistry(withDebt, dto.session), { code: 'CONTRACT' });
  // Поиск по рабочей строке — штатно у интегратора.
  const dutySearch = body();
  dutySearch.pairingSearches = {
    o1: { id: 'ps', obj: 'o1', rowId: duty.id, head: 'H1', active: true },
  };
  assert.doesNotThrow(() => validateRegistry(dutySearch, dto.session));
});

// v8.12 apartments() при managerInvites(): фильтр «Статус комплекта» застройщика —
// «Собран» = sealed && нет открытого сервиса; «Сервис» = inService
// (shipped && !resident && открытое обращение). Значение готовит сервер (kitFilter).
test('external kit filter: v8.12 developer semantics without sealed/service internals', async () => {
  const base = { shipped: true, sealed: true };
  assert.equal(externalKitFilter(base), 'packed');
  assert.equal(externalKitFilter({ ...base, resident: true }), 'packed');
  assert.equal(externalKitFilter({ ...base, service: true }), 'service');
  assert.equal(externalKitFilter({ ...base, workCase: { kind: 'service' } }), 'service');
  assert.equal(externalKitFilter({ ...base, resident: true, service: true }), 'none');
  assert.equal(externalKitFilter({ ...base, sealed: false }), 'none');

  const state = initialRegistryState();
  const data = new Map([[KEY, JSON.stringify(state)]]);
  const api = createDemoApplicationApi({
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  });
  for (const actorId of ['dev', 'manager']) {
    await api.switchDemoAccount({ actorId });
    const dto = await api.getRegistry({ objectId: 'o1' });
    const numbers = (status) =>
      filterRegistryRows(dto.rows, { status })
        .map((row) => row.number)
        .sort();
    assert.deepEqual(numbers('all'), ['302', '303', '401', '501']);
    // Р-131: заявок нет – 303 отгружена (К9), в сервисе только 501.
    assert.deepEqual(numbers('packed'), ['302', '303', '401']);
    assert.deepEqual(numbers('service'), ['501']);
    assert.ok(dto.rows.every((row) => row.sealed === undefined));
    const bad = httpBody(dto);
    bad.rows[0].kitFilter = 'assembly';
    assert.throws(() => validateRegistry(bad, dto.session), { code: 'CONTRACT' });
  }
  // Интегратору фильтр застройщика не отдаётся; его статусы — прежние.
  await api.switchDemoAccount({ actorId: 'rp' });
  const rp = await api.getRegistry({ objectId: 'o1' });
  assert.ok(rp.rows.every((row) => row.kitFilter === undefined));
  const body = httpBody(rp);
  body.rows.find((row) => row.resident).kitFilter = 'packed';
  assert.throws(() => validateRegistry(body, rp.session), { code: 'CONTRACT' });
});
