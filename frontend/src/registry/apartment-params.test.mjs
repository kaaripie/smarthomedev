// «Параметры квартиры» (v8.12 canEditApartmentParams/saveApartmentParams) на границе API ЛК:
// роль и объект только из сессии, состояния квартиры, порядок проверок, ревизия без частичной
// записи, перечитывание после перезагрузки, отражение в реестре и отчёте.
import { unpackStoredKitState } from '../api/kit-lifecycle.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApplicationApi } from '../demo/application-api.ts';
import { applicationRoutes, createHttpApplicationApi } from '../api/http-application.ts';
import { registryForWorkspace } from '../cabinet-route.ts';
import { buildApartmentReport, REPORT_COLUMNS } from './report.ts';
import {
  apartmentMeta,
  apartmentParamsError,
  canEditApartmentParams,
  paramsTexts,
} from './apartment-params.ts';

const KEY = 'smarthome-sdds-registry-v1';
function storage() {
  const memory = new Map();
  return {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, String(value)),
    removeItem: (key) => memory.delete(key),
    raw: () => unpackStoredKitState(JSON.parse(memory.get(KEY))),
    put: (state) => memory.set(KEY, JSON.stringify(state)),
    writes: () => memory.get(KEY),
  };
}
const rowOf = (registry, id) => registry.rows.find((row) => row.id === id);
async function refused(promise, code, message) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code);
    if (message) assert.equal(error.message, message);
    return true;
  });
}
async function opened(objectId = 'o1', { persist = false } = {}) {
  const store = storage();
  const api = createDemoApplicationApi(store);
  let registry = await api.getRegistry({ objectId });
  if (persist) {
    // Сохранённое хранилище: одна штатная правка a1 (значения те же), затем проверки «без записи».
    const a1 = rowOf(registry, 'a1');
    await api.updateApartmentParams({
      objectId,
      apartmentId: 'a1',
      section: a1.section,
      floor: a1.floor,
      extra: a1.extra || '',
      expectedRevision: registry.revision,
    });
    registry = await api.getRegistry({ objectId });
  }
  return { store, api, registry };
}

test('правила: порядок проверок и тексты как в saveApartmentParams', () => {
  const long = 'я'.repeat(201);
  assert.equal(
    apartmentParamsError({ section: 'x', extra: long, floor: 'x' }),
    paramsTexts.section,
  );
  assert.equal(apartmentParamsError({ section: '2', extra: long, floor: 'x' }), paramsTexts.extra);
  assert.equal(apartmentParamsError({ section: '2', extra: '', floor: 'x' }), paramsTexts.floor);
  for (const section of ['', '0', '51', '1.0', '-1', '1e1', ' '])
    assert.equal(apartmentParamsError({ section, floor: '' }), paramsTexts.section, section);
  for (const floor of ['-11', '201', '1.5', '+1', 'один'])
    assert.equal(apartmentParamsError({ section: '1', floor }), paramsTexts.floor, floor);
  for (const floor of ['', '-10', '0', '200', ' 7 '])
    assert.equal(apartmentParamsError({ section: ' 50 ', floor, extra: 'я'.repeat(200) }), '');
  assert.equal(paramsTexts.section, 'Секция — целое число от 1 до 50');
  assert.equal(paramsTexts.extra, 'Дополнительно — не более 200 символов');
  assert.equal(paramsTexts.floor, 'Этаж — целое число от -10 до 200');
  assert.equal(apartmentMeta({ floor: '', section: 3, extra: '' }), 'секция 3');
  assert.equal(
    apartmentMeta({ floor: -2, section: 1, extra: 'у лифта' }),
    'Этаж -2, секция 1, у лифта',
  );
  const base = { id: 'x', obj: 'o1' };
  const ctx = { role: 'engineer', objectId: 'o1' };
  assert.equal(canEditApartmentParams(base, ctx), true);
  assert.equal(canEditApartmentParams(base, { ...ctx, objectId: 'o2' }), false);
  assert.equal(canEditApartmentParams(base, { ...ctx, role: 'admin' }), false);
  assert.equal(canEditApartmentParams({ ...base, resident: true, shipped: true }, ctx), false);
  assert.equal(canEditApartmentParams({ ...base, shipped: true }, ctx), false);
  assert.equal(canEditApartmentParams({ ...base, shipped: true, service: true }, ctx), false);
  const started = [{ apt: 'x', status: 'Работы начаты' }];
  assert.equal(
    canEditApartmentParams({ ...base, shipped: true }, { ...ctx, services: started }),
    true,
  );
  assert.equal(
    canEditApartmentParams(
      { ...base, shipped: true, resident: true },
      { ...ctx, services: started },
    ),
    false,
  );
});

test('инженер правит этаж/секцию/дополнительно; после перезагрузки и в отчёте — новые значения', async () => {
  const { store, api, registry } = await opened();
  const before = rowOf(registry, 'a1');
  assert.equal(before.paramsEditable, true);
  const result = await api.updateApartmentParams({
    objectId: 'o1',
    apartmentId: 'a1',
    floor: ' ',
    section: '7',
    extra: '  у лифта  ',
    expectedRevision: registry.revision,
  });
  assert.equal(result.message, 'Параметры квартиры сохранены');
  assert.equal(result.revision, registry.revision + 1);
  // Новый экземпляр адаптера на том же хранилище — как перезагрузка страницы.
  const reread = await createDemoApplicationApi(store).getRegistry({ objectId: 'o1' });
  const after = rowOf(reread, 'a1');
  assert.deepEqual(
    [after.number, after.floor, after.section, after.extra, after.externalId],
    [before.number, '', 7, 'у лифта', before.externalId],
  );
  assert.equal(apartmentMeta(after), 'секция 7, у лифта');
  const stored = store.raw();
  assert.equal(
    stored.registryAudit[0].text,
    `Изменены параметры квартиры ${before.number}: этаж , секция 7, дополнительно: у лифта`,
  );
  // Прочие квартиры не изменились.
  for (const row of registry.rows.filter((item) => item.id !== 'a1'))
    assert.deepEqual(
      [rowOf(reread, row.id).floor, rowOf(reread, row.id).section, rowOf(reread, row.id).extra],
      [row.floor, row.section, row.extra],
    );
  const report = buildApartmentReport({
    rows: reread.rows,
    object: { id: reread.objectId, name: reread.objectLabel },
    stages: reread.stages,
    templates: reread.templates,
    workers: reread.workers,
  });
  const header = report.sheets[0].rows[0];
  const line = report.sheets[0].rows.find((item) => item[header.indexOf('Квартира')] === '101');
  const col = (name) => line[header.indexOf(name)];
  assert.ok(REPORT_COLUMNS.includes('Секция'));
  assert.deepEqual([col('Секция'), col('Дополнительно'), col('Этаж')], [7, 'у лифта', '']);
  // Этаж снова задан — в реестре и отчёте число.
  await api.updateApartmentParams({
    objectId: 'o1',
    apartmentId: 'a1',
    floor: '-10',
    section: 1,
    extra: '',
    expectedRevision: reread.revision,
  });
  const again = rowOf(await api.getRegistry({ objectId: 'o1' }), 'a1');
  assert.deepEqual([again.floor, again.section, again.extra], [-10, 1, '']);
  assert.equal(apartmentMeta(again), 'Этаж -10, секция 1');
});

test('ошибки проверки, устаревшая ревизия и поля только для чтения ничего не записывают', async () => {
  const { store, api, registry } = await opened();
  await api.updateApartmentParams({
    objectId: 'o1',
    apartmentId: 'a2',
    section: '2',
    floor: '3',
    extra: '',
    expectedRevision: registry.revision,
  });
  const snapshot = store.writes();
  const base = { objectId: 'o1', apartmentId: 'a2', section: '3', floor: '1', extra: '' };
  // Форма открыта на прошлой ревизии: конфликт, частичной записи нет.
  await refused(
    api.updateApartmentParams({ ...base, expectedRevision: registry.revision }),
    'CONFLICT',
    'Данные изменились. Закройте форму и откройте её снова.',
  );
  const revision = registry.revision + 1;
  const cases = [
    [{ section: '0', extra: 'я'.repeat(201) }, paramsTexts.section],
    [{ extra: 'я'.repeat(201), floor: '999' }, paramsTexts.extra],
    [{ floor: '201' }, paramsTexts.floor],
    [{ number: '999' }, paramsTexts.readonlyField],
    [{ externalId: 'ZZZZZZZZ' }, paramsTexts.readonlyField],
    [{ rows: [] }, paramsTexts.invalid],
    [{ section: { value: 1 } }, paramsTexts.invalid],
  ];
  for (const [patch, message] of cases)
    await refused(
      api.updateApartmentParams({ ...base, ...patch, expectedRevision: revision }),
      'VALIDATION',
      message,
    );
  assert.equal(store.writes(), snapshot);
  const row = rowOf(await createDemoApplicationApi(store).getRegistry({ objectId: 'o1' }), 'a2');
  assert.deepEqual([row.section, row.floor, row.number], [2, 3, '102']);
});

test('у жителя (архив), отгружена без начатых работ, сервис без статуса: отказ, запись не меняется', async () => {
  const { store, api, registry } = await opened('o1', { persist: true });
  const snapshot = store.writes();
  const archived = JSON.stringify(store.raw().rows.find((row) => row.id === 'a7'));
  for (const [id, message] of [
    ['a7', paramsTexts.resident],
    // 501 (a9) в демо – сервис «Работы начаты», правка разрешена (следующий тест).
    ['a6', paramsTexts.shipped],
  ]) {
    // Строка «У жителя» идёт через архивный allowlist: поля правки в ней нет вовсе.
    if (id === 'a7') assert.equal('paramsEditable' in rowOf(registry, id), false);
    else assert.equal(rowOf(registry, id).paramsEditable, false, id);
    await refused(
      api.updateApartmentParams({
        objectId: 'o1',
        apartmentId: id,
        section: '9',
        floor: '9',
        extra: 'x',
        expectedRevision: registry.revision,
      }),
      'BLOCKED',
      message,
    );
  }
  assert.equal(store.writes(), snapshot);
  assert.equal(JSON.stringify(store.raw().rows.find((row) => row.id === 'a7')), archived);
});

test('отгруженная квартира правится только при сервисе «Работы начаты»; у жителя — никогда', async () => {
  const { store } = await opened('o1', { persist: true });
  const state = store.raw();
  // Журнал UC-18: у a6 закрытая заявка из сида; добавляем открытую подтверждённую (работы не
  // начаты) и, для квартиры у жителя, заявку с начатыми работами.
  state.services = [
    ...state.services.filter((item) => item.apt !== 'a7'),
    { id: 'T-1', kind: 'request', apt: 'a6', status: 'Подтверждена' },
    { id: 'T-2', kind: 'request', apt: 'a7', status: 'Работы начаты' },
  ];
  store.put(state);
  let api = createDemoApplicationApi(store);
  let registry = await api.getRegistry({ objectId: 'o1' });
  assert.equal(rowOf(registry, 'a6').paramsEditable, false);
  assert.notEqual(rowOf(registry, 'a7').paramsEditable, true);
  const next = store.raw();
  next.services.find((item) => item.id === 'T-1').status = 'Работы начаты';
  store.put(next);
  api = createDemoApplicationApi(store);
  registry = await api.getRegistry({ objectId: 'o1' });
  assert.equal(rowOf(registry, 'a6').paramsEditable, true);
  await api.updateApartmentParams({
    objectId: 'o1',
    apartmentId: 'a6',
    section: '4',
    floor: '',
    extra: 'сервис',
    expectedRevision: registry.revision,
  });
  const after = rowOf(await createDemoApplicationApi(store).getRegistry({ objectId: 'o1' }), 'a6');
  assert.deepEqual(
    [after.section, after.floor, after.extra, after.shipped],
    [4, '', 'сервис', true],
  );
  await refused(
    api.updateApartmentParams({
      objectId: 'o1',
      apartmentId: 'a7',
      section: '4',
      floor: '',
      extra: '',
      expectedRevision: registry.revision + 1,
    }),
    'BLOCKED',
    paramsTexts.resident,
  );
});

test('чужая роль и подмена роли: кнопки нет, команда отклоняется без записи', async () => {
  const { store, api, registry } = await opened('o1', { persist: true });
  const snapshot = store.writes();
  const command = {
    objectId: 'o1',
    apartmentId: 'a1',
    section: '5',
    floor: '',
    extra: '',
    expectedRevision: registry.revision,
  };
  // Параметры квартир правит только инженер; Администратор создаёт и импортирует (Р-02).
  for (const actorId of ['admin', 'rp', 'w1', 'manager']) {
    await api.switchDemoAccount({ actorId });
    const view = await api.getRegistry({ objectId: 'o1' });
    assert.ok(
      view.rows.every((row) => row.paramsEditable !== true),
      actorId,
    );
    await refused(api.updateApartmentParams(command), 'FORBIDDEN');
    await refused(api.updateApartmentParams({ ...command, role: 'engineer' }), 'FORBIDDEN');
  }
  assert.equal(store.writes(), snapshot);
});

test('чужой объект: квартира другого объекта неотличима от несуществующей', async () => {
  const { store, api } = await opened('o2');
  const { revision, externalId } = await api.suggestApartmentExternalId({ objectId: 'o2' });
  const created = await api.createApartment({
    objectId: 'o2',
    number: '101',
    floor: '',
    section: '1',
    extra: '',
    externalId,
    expectedRevision: revision,
  });
  const other = created.apartment.id;
  const snapshot = store.writes();
  const base = { section: '2', floor: '', extra: '', expectedRevision: created.revision };
  await refused(
    api.updateApartmentParams({ ...base, objectId: 'o1', apartmentId: other }),
    'NOT_FOUND',
  );
  await refused(
    api.updateApartmentParams({ ...base, objectId: 'o2', apartmentId: 'a1' }),
    'NOT_FOUND',
  );
  await refused(
    api.updateApartmentParams({ ...base, objectId: 'o3', apartmentId: 'a1' }),
    'NOT_FOUND',
  );
  await refused(
    api.updateApartmentParams({ ...base, objectId: 'nope', apartmentId: 'a1' }),
    'NOT_FOUND',
  );
  assert.equal(store.writes(), snapshot);
  // Правка в o2 не трогает одноимённую квартиру 101 в o1 (номер в команде не участвует).
  await api.updateApartmentParams({ ...base, objectId: 'o2', apartmentId: other });
  const o1 = rowOf(await api.getRegistry({ objectId: 'o1' }), 'a1');
  assert.equal(o1.section, 1);
});

test('HTTP: маршрут команды, привязка объекта, контракт paramsEditable', async () => {
  assert.equal(applicationRoutes.updateApartmentParams, '/commands/update-apartment-params');
  const calls = [];
  const bound = registryForWorkspace(
    { mode: 'http', updateApartmentParams: async (input) => calls.push(input) },
    { selectedObjectId: 'o2', account: { id: 'engineer' }, role: 'engineer' },
  );
  await bound.updateApartmentParams({ apartmentId: 'a1', objectId: 'o1' });
  assert.equal(calls[0].objectId, 'o2');

  const session = { actorId: 'u1', role: 'admin', displayName: 'Сотрудник', csrfToken: 't' };
  const registry = (paramsEditable) => ({
    session,
    revision: 1,
    objectId: 'o1',
    objectLabel: 'Объект',
    rows: [{ id: 'a1', obj: 'o1', number: '1', paramsEditable }],
    templates: [],
    workers: [],
    roles: { admin: 'Администратор', engineer: 'Инженер' },
    stages: {},
    capabilities: {
      admin: { template: false, worker: true },
      engineer: { template: true, worker: true, apartments: true },
    },
  });
  const http = (body) =>
    createHttpApplicationApi({
      baseUrl: '/api/cabinet/v1',
      fetchImpl: async () => new Response(JSON.stringify(body), { status: 200 }),
    });
  await refused(http(registry(true)).getRegistry({ objectId: 'o1' }), 'CONTRACT');
  await refused(http(registry('yes')).getRegistry({ objectId: 'o1' }), 'CONTRACT');
  assert.equal(
    (await http(registry(false)).getRegistry({ objectId: 'o1' })).rows[0].paramsEditable,
    false,
  );
  const engineer = { ...registry(true), session: { ...session, role: 'engineer' } };
  assert.equal((await http(engineer).getRegistry({ objectId: 'o1' })).rows[0].paramsEditable, true);
});

// v8.12 allow('engineer') = access() && me().roles.includes('engineer'): роль инженера как
// дополнительная даёт оба действия (UC-02 и параметры) в доступном объекте, независимо от порядка.
async function multiRole(roles, objects = ['o1']) {
  const { store, api: engineer } = await opened('o1', { persist: true });
  const state = store.raw();
  const rp = state.people.find((person) => person.id === 'rp');
  Object.assign(rp, { roles, objects });
  store.put(state);
  const api = createDemoApplicationApi(store);
  await api.switchDemoAccount({ actorId: 'rp' });
  return { store, api, engineer };
}

for (const roles of [
  ['rp', 'engineer'],
  ['engineer', 'rp'],
]) {
  test(`дополнительная роль инженера (${roles.join(', ')}): оба действия разрешены сервером`, async () => {
    const { store, api } = await multiRole(roles);
    const registry = await api.getRegistry({ objectId: 'o1' });
    const role = registry.session.role;
    assert.notEqual(role, 'engineer', 'основная роль сессии — не инженер');
    assert.equal(registry.capabilities[role].apartments, true);
    assert.equal(rowOf(registry, 'a1').paramsEditable, true);
    assert.equal('paramsEditable' in rowOf(registry, 'a7'), false);
    const saved = await api.updateApartmentParams({
      role,
      objectId: 'o1',
      apartmentId: 'a1',
      section: '3',
      floor: '',
      extra: '',
      expectedRevision: registry.revision,
    });
    assert.equal(saved.message, paramsTexts.saved);
    const { externalId, revision } = await api.suggestApartmentExternalId({ objectId: 'o1' });
    const added = await api.createApartment({
      role,
      objectId: 'o1',
      number: '990',
      floor: '',
      section: '1',
      extra: '',
      externalId,
      expectedRevision: revision,
    });
    assert.equal(added.apartment.number, '990');
    const reread = await createDemoApplicationApi(store).getRegistry({ objectId: 'o1' });
    assert.equal(rowOf(reread, 'a1').section, 3);
    assert.ok(reread.rows.some((row) => row.number === '990'));
  });
}

test('порядок ролей не влияет на ответ; без роли инженера или без доступа к объекту — отказ', async () => {
  const views = [];
  for (const roles of [
    ['rp', 'engineer'],
    ['engineer', 'rp'],
  ]) {
    const { api } = await multiRole(roles);
    const view = await api.getRegistry({ objectId: 'o1' });
    views.push(
      JSON.stringify([view.session, view.capabilities, view.rows.map((r) => r.paramsEditable)]),
    );
  }
  assert.equal(views[0], views[1]);
  // Инженер как дополнительная роль, но объекта o1 у аккаунта нет: объект недоступен целиком.
  const scoped = await multiRole(['rp', 'engineer'], ['o2']);
  const snapshot = scoped.store.writes();
  await refused(scoped.api.getRegistry({ objectId: 'o1' }), 'NOT_FOUND');
  await refused(
    scoped.api.updateApartmentParams({
      objectId: 'o1',
      apartmentId: 'a1',
      section: '2',
      floor: '',
      extra: '',
      expectedRevision: 0,
    }),
    'NOT_FOUND',
  );
  await refused(scoped.api.suggestApartmentExternalId({ objectId: 'o1' }), 'NOT_FOUND');
  // Р-137: Администратор – сторона застройщика; вместе с инженером – смешанная запись, fail closed.
  for (const roles of [
    ['admin', 'engineer'],
    ['engineer', 'admin'],
  ]) {
    const mixed = await multiRole(roles);
    const registry = await mixed.api.getRegistry({ objectId: 'o1' });
    assert.equal(registry.capabilities[registry.session.role].apartments, false, roles.join('+'));
    assert.ok(registry.rows.every((r) => r.paramsEditable !== true));
  }
  // Без роли инженера: подсунутые в теле roles затираются ролями учётной записи.
  const plain = await multiRole(['rp']);
  const view = await plain.api.getRegistry({ objectId: 'o1' });
  assert.equal(view.capabilities.rp.apartments, false);
  for (const name of ['updateApartmentParams', 'suggestApartmentExternalId'])
    await refused(
      plain.api[name]({
        roles: ['engineer'],
        objectId: 'o1',
        apartmentId: 'a1',
        section: '2',
        floor: '',
        extra: '',
        expectedRevision: view.revision,
      }),
      'FORBIDDEN',
    );
  assert.equal(scoped.store.writes(), snapshot);
});

test('сторона застройщика не получает право ни при каком наборе ролей', async () => {
  for (const roles of [
    ['admin', 'engineer'],
    ['engineer', 'manager'],
  ]) {
    const { api, store } = await multiRole(roles);
    const snapshot = store.writes();
    const view = await api.getRegistry({ objectId: 'o1' });
    assert.equal(view.capabilities[view.session.role].apartments, false, roles.join());
    // Внешний DTO менеджера: поля правки нет (allowlist registry-row-contract); у Администратора
    // полная проекция, но правка параметров закрыта.
    if (roles.includes('manager')) assert.ok(view.rows.every((row) => !('paramsEditable' in row)));
    else assert.ok(view.rows.every((row) => row.paramsEditable !== true));
    await refused(
      api.updateApartmentParams({
        objectId: 'o1',
        apartmentId: 'a6',
        section: '2',
        floor: '',
        extra: '',
        expectedRevision: view.revision,
      }),
      'FORBIDDEN',
    );
    assert.equal(store.writes(), snapshot);
  }
});

test('HTTP-guard: инженер сессии, сторона и архив ограничивают положительные флаги реестра', async () => {
  const dto = (role, rows, apartments = true, roles) => ({
    session: { actorId: 'u1', role, roles, displayName: 'Сотрудник', csrfToken: 't' },
    revision: 1,
    objectId: 'o1',
    objectLabel: 'Объект',
    rows,
    templates: [],
    workers: [],
    roles: { [role]: 'Роль' },
    stages: {},
    capabilities: { [role]: { template: false, worker: false, apartments } },
  });
  const http = (body) =>
    createHttpApplicationApi({
      fetchImpl: async () => new Response(JSON.stringify(body), { status: 200 }),
    });
  const shipped = { id: 'a1', obj: 'o1', number: '1', shipped: true };
  for (const role of ['manager']) {
    await refused(http(dto(role, [shipped])).getRegistry({ objectId: 'o1' }), 'CONTRACT');
    await refused(
      http(dto(role, [{ ...shipped, paramsEditable: true }], false)).getRegistry({
        objectId: 'o1',
      }),
      'CONTRACT',
    );
  }
  await refused(
    http(
      dto('rp', [{ ...shipped, resident: true, paramsEditable: true }], true, ['rp', 'engineer']),
    ).getRegistry({ objectId: 'o1' }),
    'CONTRACT',
  );
  await refused(
    http(dto('rp', [{ ...shipped, paramsEditable: true }], false, ['rp', 'engineer'])).getRegistry({
      objectId: 'o1',
    }),
    'CONTRACT',
  );
  const row = { ...shipped, paramsEditable: true };
  // Р-02, Р-137: Администратор создаёт квартиры (apartments), но параметры правит только инженер.
  for (const roles of [null, 'engineer'])
    for (const [apartments, item] of [
      [true, shipped],
      [true, row],
    ])
      await refused(http(dto('admin', [item], apartments, roles)).getRegistry(), 'CONTRACT');
  for (const roles of [undefined, ['admin']]) {
    assert.equal(
      (await http(dto('admin', [shipped], true, roles)).getRegistry()).capabilities.admin
        .apartments,
      true,
    );
    for (const [apartments, item] of [
      [false, row],
      [true, row],
    ])
      await refused(http(dto('admin', [item], apartments, roles)).getRegistry(), 'CONTRACT');
  }
  // Администратор вместе с ролями интегратора – смешанная запись: положительные флаги – нарушение.
  for (const roles of [
    ['admin', 'engineer'],
    ['engineer', 'admin'],
    ['admin', 'engineer', 'manager'],
  ])
    for (const [apartments, item] of [
      [true, shipped],
      [false, row],
      [true, row],
    ])
      await refused(http(dto('admin', [item], apartments, roles)).getRegistry(), 'CONTRACT');
  for (const role of ['rp']) {
    for (const roles of [
      [role, 'engineer'],
      ['engineer', role],
    ]) {
      const ok = await http(dto(role, [row], true, roles)).getRegistry();
      assert.deepEqual(ok.session.roles, roles);
      assert.equal(ok.rows[0].paramsEditable, true);
    }
  }
});
