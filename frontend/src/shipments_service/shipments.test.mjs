import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canCreateShipment,
  canViewShipments,
  checkShipmentList,
  isShipmentDate,
  normalizeApartmentIds,
  shipmentBlockerCode,
  shipmentCandidateRows,
  shipmentReasons,
  shippingReady,
  shipLabel,
  validateShipmentDraft,
} from './shipment-rules.ts';
import { createShipmentMethods, createShipmentService } from './shipment-api.ts';

class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const t1 = {
  id: 't1',
  family: 't1',
  name: 'Однокомнатная',
  obj: 'o1',
  version: 2,
  published: true,
};
const t1v3 = { ...t1, id: 't1v3', version: 3 };
const packedRow = (id, number, extra = {}) => ({
  id,
  number,
  section: 1,
  obj: 'o1',
  tpl: 't1',
  version: 2,
  snapshot: { ...t1 },
  sealed: true,
  ...extra,
});

function fixture(extraRows = []) {
  let state = {
    revision: 5,
    templates: [t1],
    rows: [
      packedRow('a48', '048'),
      packedRow('a49', '049', { extra: 'кладовая' }),
      packedRow('a54', '054'),
      packedRow('a31', '031', { shipped: true }),
      { id: 'a10', number: '010', section: 1, obj: 'o1' },
      ...extraRows,
    ],
    shipments: [
      { id: 'ship-seed-02', obj: 'o1', date: '2026-11-10', apartmentIds: [] },
      { id: 'ship-seed-01', obj: 'o1', date: '2026-11-16', apartmentIds: ['a31'] },
    ],
  };
  let writes = 0;
  const api = createShipmentMethods({
    read: () => structuredClone(state),
    save: (next) => {
      writes++;
      state = structuredClone(next);
    },
    ApiError,
    now: () => '2026-12-08T17:00:00.000Z',
  });
  return { api, state: () => state, writes: () => writes, set: (fn) => fn(state) };
}

const ctx = (state) => ({ objectId: 'o1', templates: state.templates, services: state.services });
const draft = { date: '2026-12-08', basis: 'Акт № 1' };
const create = (api, extra = {}) =>
  api.createShipment({
    role: 'rp',
    actorId: 'rp1',
    objectId: 'o1',
    apartmentIds: ['a48', 'a49'],
    ...draft,
    ...extra,
  });

test('права (Р-77): оформляет только rp, admin и dev читают историю, прочие без доступа', async () => {
  assert.deepEqual(
    ['admin', 'rp', 'dev', 'engineer', 'tech', 'manager', 'resident', 'x'].map((r) => [
      canViewShipments(r),
      canCreateShipment(r),
    ]),
    [
      [true, false],
      [true, true],
      [true, false],
      [false, false],
      [false, false],
      [false, false],
      [false, false],
      [false, false],
    ],
  );
  const { api, writes } = fixture();
  const history = await api.listShipments({ role: 'dev', actorId: 'u1', objectId: 'o1' });
  const adminHistory = await api.listShipments({ role: 'admin', actorId: 'u1', objectId: 'o1' });
  assert.equal(adminHistory.items.length, 2);
  assert.deepEqual(
    history.items.map((item) => item.id),
    ['ship-seed-01', 'ship-seed-02'],
  );
  for (const call of [
    () => api.listShipmentCandidates({ role: 'dev', actorId: 'u1', objectId: 'o1' }),
    () => api.checkShipment({ role: 'dev', actorId: 'u1', objectId: 'o1', apartmentIds: ['a48'] }),
    () => create(api, { role: 'dev' }),
    () => create(api, { role: 'tech' }),
    () => create(api, { role: 'admin' }),
    () => api.listShipmentCandidates({ role: 'admin', actorId: 'u1', objectId: 'o1' }),
    () =>
      api.checkShipment({ role: 'admin', actorId: 'u1', objectId: 'o1', apartmentIds: ['a48'] }),
    () => api.listShipments({ role: 'engineer', actorId: 'u1', objectId: 'o1' }),
  ]) {
    await assert.rejects(call, {
      code: 'FORBIDDEN',
      message: 'Раздел доступен руководителю проекта.',
    });
  }
  assert.equal(writes(), 0);
});

test('причины недоступности в порядке прототипа reason(a,"shipment")', () => {
  const state = { templates: [t1] };
  const c = ctx(state);
  const all = packedRow('x', '1', {
    rework: true,
    service: true,
    obj: 'o2',
    resident: true,
    shipped: true,
  });
  assert.equal(shipmentBlockerCode(all, c), 'KIT_IN_REWORK');
  assert.equal(shipmentBlockerCode({ ...all, rework: false }, c), 'SERVICE_OR_CHANGE_OPEN');
  const seq = [
    [{ returnToWork: { status: 'Активен' } }, 'KIT_IN_REWORK'],
    [{ returnToWork: { status: 'Завершён' } }, ''],
    [{ service: true }, 'SERVICE_OR_CHANGE_OPEN'],
    [{ obj: 'o2' }, 'OTHER_OBJECT'],
    [{ resident: true, shipped: true }, 'RESIDENT_ACCEPTED'],
    [{ shipped: true }, 'ALREADY_SHIPPED'],
    [{ sealed: false }, 'NOT_SEALED'],
    [{ checkInProgress: 'test-check' }, 'PROBLEM_OR_OPERATION'],
    [{ problem: 'Сбой' }, ''],
    [{ started: true }, 'PROBLEM_OR_OPERATION'],
    [{ started: true, paused: true }, ''],
    [{ tpl: undefined, version: undefined, snapshot: undefined }, 'NO_PUBLISHED_CONFIG'],
  ];
  for (const [patch, code] of seq) {
    assert.equal(shipmentBlockerCode(packedRow('x', '1', patch), c), code, JSON.stringify(patch));
  }
  const services = [{ apt: 'x', status: 'Подтверждена' }];
  assert.equal(
    shipmentBlockerCode(packedRow('x', '1'), { ...c, services }),
    'SERVICE_OR_CHANGE_OPEN',
  );
  const closed = [{ apt: 'x', status: 'Отклонена' }];
  assert.equal(shipmentBlockerCode(packedRow('x', '1'), { ...c, services: closed }), '');
  const decision = { objectId: 'o1', templates: [t1, t1v3] };
  assert.equal(shipmentBlockerCode(packedRow('x', '1'), decision), '');
  assert.equal(shipmentReasons.NOT_SEALED, 'Нет подтверждённой упаковки и пломбы');
});

test('кандидаты: собранные неотгруженные без доработки, по номеру, с причиной', async () => {
  const { api } = fixture([
    packedRow('a05', '5', { checkInProgress: 'test-check' }),
    packedRow('a07', '007', { rework: true }),
    packedRow('a11', '011', { obj: 'o2' }),
  ]);
  const list = await api.listShipmentCandidates({ role: 'rp', actorId: 'u1', objectId: 'o1' });
  assert.deepEqual(
    list.items.map((item) => [item.number, item.selectable, item.blocker?.reason ?? null]),
    [
      ['5', false, 'PROBLEM_OR_OPERATION'],
      ['048', true, null],
      ['049', true, null],
      ['054', true, null],
    ],
  );
  assert.equal(list.items[2].kitCode, 'KIT-049');
  assert.deepEqual(list.items[1].template, {
    name: 'Однокомнатная',
    version: 2,
    stateLabel: 'Применён',
  });
  assert.deepEqual(list.items[1].kitStatus, { key: 'packed', label: 'Собран' });
  assert.equal(list.items[1].worker, null);
  assert.equal(
    shipLabel({ number: '049', section: 1, extra: 'кладовая' }),
    '049, секция 1, кладовая',
  );
  assert.equal(
    shipmentCandidateRows([packedRow('n', '1', { sealed: false })], ctx({ templates: [t1] }))
      .length,
    0,
  );
});

test('основание и дата: обязательны, дата календарная, основание ≤ 10000', () => {
  const text = 'Укажите дату и основание передачи';
  assert.equal(validateShipmentDraft({ date: '', basis: 'А' }).message, text);
  assert.equal(validateShipmentDraft({ date: '2026-12-08', basis: '  \n ' }).message, text);
  assert.equal(validateShipmentDraft({}).message, text);
  assert.equal(validateShipmentDraft({ date: '2026-12-08', basis: 'А' }).ok, true);
  assert.equal(validateShipmentDraft({ date: '2030-01-01', basis: 'А' }).ok, true);
  assert.equal(validateShipmentDraft({ date: '2026-02-30', basis: 'А' }).errors[0].field, 'date');
  assert.equal(isShipmentDate('08.12.2026'), false);
  assert.equal(isShipmentDate('2028-02-29'), true);
  assert.equal(validateShipmentDraft({ date: '2026-12-08', basis: 'я'.repeat(10000) }).ok, true);
  assert.equal(
    validateShipmentDraft({ date: '2026-12-08', basis: 'я'.repeat(10001) }).errors[0].field,
    'basis',
  );
  assert.equal(normalizeApartmentIds([]).error, 'Выберите комплекты');
  assert.equal(normalizeApartmentIds(['', 'a']).error, 'Выберите комплекты');
  assert.deepEqual(normalizeApartmentIds(['a', 'b', 'a']).ids, ['a', 'b']);
});

test('проверка списка: «Доступен», причина или «Запись недоступна»', async () => {
  const { api, writes } = fixture([packedRow('a11', '011', { obj: 'o2' })]);
  const result = await api.checkShipment({
    role: 'rp',
    actorId: 'u1',
    objectId: 'o1',
    apartmentIds: ['a48', 'a31', 'a10', 'nope', 'a11'],
  });
  assert.equal(result.ok, false);
  assert.deepEqual(
    result.items.map((item) => [item.label, item.message]),
    [
      ['048, секция 1', 'Доступен'],
      ['031, секция 1', 'Уже у застройщика'],
      ['010, секция 1', 'Нет подтверждённой упаковки и пломбы'],
      ['Запись недоступна', 'Нет доступа'],
      ['Запись недоступна', 'Нет доступа'],
    ],
  );
  await assert.rejects(
    api.checkShipment({ role: 'rp', actorId: 'u1', objectId: 'o1', apartmentIds: [] }),
    {
      code: 'VALIDATION',
      message: 'Выберите комплекты',
    },
  );
  assert.equal(writes(), 0);
});

test('подтверждение фиксирует отгрузку, квартиры, аудит и тост эталона', async () => {
  const { api, state } = fixture();
  const result = await create(api);
  assert.equal(result.message, 'Передача зафиксирована: 2 комплектов');
  assert.equal(result.revision, 6);
  assert.deepEqual(result.shipment, {
    id: 'ship1',
    obj: 'o1',
    date: '2026-12-08',
    basis: 'Акт № 1',
    apartmentIds: ['a48', 'a49'],
    numbers: ['048', '049'],
    items: [
      { id: 'a48', number: '048', section: 1, extra: undefined, kit: 'KIT-048' },
      { id: 'a49', number: '049', section: 1, extra: 'кладовая', kit: 'KIT-049' },
    ],
    createdAt: '2026-12-08T17:00:00.000Z',
    createdBy: 'rp1',
  });
  const rows = state().rows.filter((row) => ['a48', 'a49'].includes(row.id));
  assert.ok(
    rows.every((row) => row.shipped && row.shipdate === '2026-12-08' && row.basis === 'Акт № 1'),
  );
  assert.equal(state().rows.find((row) => row.id === 'a54').shipped, undefined);
  assert.equal(state().audit[0].text, 'Отгрузка ship1: 048, секция 1, 049, секция 1, кладовая');
  const history = await api.listShipments({ role: 'dev', actorId: 'u1', objectId: 'o1' });
  assert.equal(history.items[0].id, 'ship1');
  const candidates = await api.listShipmentCandidates({
    role: 'rp',
    actorId: 'u1',
    objectId: 'o1',
  });
  assert.deepEqual(
    candidates.items.map((item) => item.number),
    ['054'],
  );
});

test('повторная проверка при подтверждении: изменение готовности – ничего не меняется', async () => {
  const { api, state, writes, set } = fixture();
  set((s) => {
    s.rows.find((row) => row.id === 'a49').service = true;
  });
  await assert.rejects(create(api), (error) => {
    assert.equal(error.code, 'CONFLICT');
    assert.equal(error.reason, 'SHIPMENT_LIST_CHANGED');
    assert.equal(error.message, 'Список комплектов изменился');
    assert.deepEqual(
      error.details.items.map((item) => [item.apartmentId, item.ok, item.message]),
      [
        ['a48', true, 'Доступен'],
        ['a49', false, 'Открыт сервис или работа по изменению'],
      ],
    );
    return true;
  });
  assert.equal(writes(), 0);
  assert.equal(state().rows.find((row) => row.id === 'a48').shipped, undefined);
  assert.equal(state().shipments.length, 2);
});

test('подтверждение: согласованный список должен совпасть, повтор отгрузки запрещён', async () => {
  const { api, writes } = fixture();
  await assert.rejects(create(api, { agreedApartmentIds: ['a48'] }), {
    code: 'CONFLICT',
    reason: 'SHIPMENT_LIST_CHANGED',
  });
  await assert.rejects(create(api, { basis: ' ' }), {
    code: 'VALIDATION',
    message: 'Укажите дату и основание передачи',
  });
  await assert.rejects(create(api, { apartmentIds: [] }), {
    code: 'VALIDATION',
    message: 'Выберите комплекты',
  });
  await assert.rejects(create(api, { objectId: 'o9' }), { code: 'NOT_FOUND' });
  assert.equal(writes(), 0);
  await create(api);
  await assert.rejects(create(api), (error) => {
    assert.equal(error.details.items[0].message, 'Уже у застройщика');
    return true;
  });
  assert.equal(writes(), 1);
});

test('идемпотентность: повтор с тем же ключом возвращает ту же отгрузку', async () => {
  const { api, writes } = fixture();
  const first = await create(api, { idempotencyKey: 'k1' });
  const again = await create(api, { idempotencyKey: 'k1' });
  assert.equal(again.replayed, true);
  assert.deepEqual(again.shipment, first.shipment);
  await assert.rejects(create(api, { idempotencyKey: 'k1', basis: 'Другое' }), {
    code: 'CONFLICT',
  });
  assert.equal(writes(), 1);
});

test('shippingReady и checkShipmentList согласованы для пустого и чужого списка', () => {
  const state = { templates: [t1] };
  assert.equal(shippingReady(null, ctx(state)), false);
  assert.equal(checkShipmentList([], { rows: [], ...ctx(state) }).ok, false);
});

test('сервис: роль и автор только из сессии, объект только из серверного списка', async () => {
  let state = {
    revision: 1,
    templates: [t1, { ...t1, id: 't1o2', obj: 'o2' }],
    rows: [
      packedRow('a48', '048'),
      {
        ...packedRow('b01', '101'),
        obj: 'o2',
        tpl: 't1o2',
        snapshot: { ...t1, id: 't1o2', obj: 'o2' },
      },
    ],
    shipments: [{ id: 'ship-o2', obj: 'o2', date: '2026-11-01', apartmentIds: [], items: [] }],
  };
  const service = createShipmentService({
    read: () => structuredClone(state),
    save: (next) => (state = structuredClone(next)),
    ApiError,
    now: () => '2026-12-08T17:00:00.000Z',
  });
  const dev = { actorId: 'dev1', role: 'dev', objectIds: ['o1'] };
  const rp = { actorId: 'rp1', role: 'rp', objectIds: ['o1'] };
  const input = { objectId: 'o1', apartmentIds: ['a48'], date: '2026-12-08', basis: 'Акт' };
  await assert.rejects(service.createShipment(dev, { ...input, role: 'rp', actorId: 'rp1' }), {
    code: 'FORBIDDEN',
  });
  await assert.rejects(service.listShipments(null, { objectId: 'o1' }), { code: 'AUTH_REQUIRED' });
  for (const call of [
    () => service.listShipments(rp, { objectId: 'o2', objectIds: ['o2'] }),
    () => service.listShipmentCandidates(rp, { objectId: 'o2' }),
    () => service.checkShipment(rp, { objectId: 'o2', apartmentIds: ['b01'] }),
    () => service.createShipment(rp, { ...input, objectId: 'o2', apartmentIds: ['b01'] }),
  ]) {
    await assert.rejects(call, { code: 'NOT_FOUND', message: 'Объект не найден' });
  }
  const own = await service.listShipments(rp, { objectId: 'o1' });
  assert.deepEqual(own.items, []);
  const check = await service.checkShipment(rp, { objectId: 'o1', apartmentIds: ['b01'] });
  assert.deepEqual(check.items[0], {
    apartmentId: 'b01',
    label: 'Запись недоступна',
    ok: false,
    reason: 'NOT_FOUND',
    message: 'Нет доступа',
  });
  const created = await service.createShipment(
    { ...rp, actorId: 'rp1' },
    { ...input, actorId: 'admin-forged', idempotencyKey: 'k' },
  );
  assert.equal(created.shipment.createdBy, 'rp1');
  assert.equal(state.audit[0].who, 'rp1');
  // Тот же ключ другого автора не раскрывает чужую отгрузку и не создаёт новую.
  const other = { actorId: 'rp2', role: 'rp', objectIds: ['o1'] };
  await assert.rejects(service.createShipment(other, { ...input, idempotencyKey: 'k' }), {
    code: 'CONFLICT',
    reason: 'SHIPMENT_LIST_CHANGED',
  });
  assert.equal(state.shipments.length, 2);
});

test('сервис fail closed: без objectIds в сессии доступа нет; пустой разрешённый объект валиден', async () => {
  const state = { revision: 1, templates: [t1], rows: [packedRow('a48', '048')], shipments: [] };
  const service = createShipmentService({
    read: () => structuredClone(state),
    save: () => {},
    ApiError,
  });
  for (const session of [
    { actorId: 'rp1', role: 'rp' },
    { actorId: 'rp1', role: 'rp', objectIds: 'o1' },
    { actorId: 'rp1', role: 'rp', objectIds: [''] },
  ]) {
    await assert.rejects(service.listShipments(session, { objectId: 'o1' }), {
      code: 'AUTH_REQUIRED',
    });
  }
  const empty = { actorId: 'rp1', role: 'rp', objectIds: ['o1', 'o3'] };
  assert.deepEqual((await service.listShipments(empty, { objectId: 'o3' })).items, []);
  const candidates = await service.listShipmentCandidates(empty, { objectId: 'o3' });
  assert.deepEqual([candidates.items, candidates.total], [[], 0]);
  await assert.rejects(service.listShipments(empty, { objectId: 'o2' }), { code: 'NOT_FOUND' });
});
