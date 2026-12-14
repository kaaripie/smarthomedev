import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createManualReturns,
  finalizeManualReturn,
  reworkAuthor,
  reworkBlocker,
} from './manual-return.ts';
import { createShipmentService } from '../shipments_service/shipment-api.ts';
class E extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
function fixture(roles = ['rp'], override = {}, proven = () => true) {
  const tpl = { id: 't', obj: 'o', family: 'f', version: 1, published: true };
  const row = {
    id: 'a',
    number: '1',
    obj: 'o',
    tpl: 't',
    version: 1,
    sealed: true,
    worker: 'w',
    packing: { done: { by: 'w', at: 'first' } },
    readySnapshot: { schema: 1, rowId: 'a', objectId: 'o', at: 'first', history: [] },
    ...override,
  };
  let state = {
    revision: 1,
    rows: [row],
    templates: [tpl],
    workers: [{ id: 'w', name: 'Наладчик' }],
    objects: [{ id: 'o', type: 'apt' }],
    services: [],
  };
  const read = () => structuredClone(state),
    save = (v) => {
      state = structuredClone(v);
    };
  const person = { active: true, roles, id: 'p', name: 'Оператор' };
  const api = createManualReturns({
    resolve: () => ({ state: read(), person, objectId: 'o' }),
    save,
    ApiError: E,
    proven,
  });
  const shipments = createShipmentService({ read, save, ApiError: E });
  const session = { actorId: 'p', role: 'rp', objectIds: ['o'] },
    ship = { objectId: 'o', apartmentIds: ['a'], basis: 'Акт', date: '2026-12-08' };
  return {
    api,
    read,
    save,
    shipments,
    session,
    ship,
    person,
    start: (extra = {}) =>
      api.startManualReturn({
        rowId: 'a',
        expectedRevision: 1,
        workerId: 'w',
        basis: '  Повторная упаковка  ',
        ...extra,
      }),
  };
}

for (const [label, roles, changes, proof, code] of [
  ['наладчик', ['tech'], {}, true, 'FORBIDDEN'],
  ['инженер без подтверждений', ['engineer'], {}, false, 'BLOCKED'],
  ['внешний', ['dev', 'rp'], {}, true, 'FORBIDDEN'],
  ['чужой объект', ['admin'], { obj: 'other' }, true, 'NOT_FOUND'],
  ['отгружен', ['rp'], { shipped: true }, true, 'NOT_FOUND'],
  ['у жителя', ['rp'], { resident: true }, true, 'NOT_FOUND'],
  ['штатный флаг R4', ['rp'], { rework: true }, true, 'BLOCKED'],
  ['архив чужой квартиры', ['rp'], { readySnapshot: { rowId: 'x' } }, true, 'BLOCKED'],
  ['нет 5 этапов', ['admin'], {}, false, 'BLOCKED'],
  ['не завершено', ['admin'], { sealed: false }, true, 'BLOCKED'],
  ['неизвестный результат', ['rp'], { checkInProgress: 'test-check' }, true, 'BLOCKED'],
  ['текущий сервис', ['rp'], { service: true }, true, 'BLOCKED'],
])
  test(label + ': без записи', async () => {
    const f = fixture(roles, changes, () => proof),
      before = f.read();
    await assert.rejects(f.start({ role: 'admin', sealed: true, proof: true }), { code });
    assert.deepEqual(f.read(), before);
  });
test('основание и свежая ревизия обязательны; завершить без новой пломбы нельзя', async () => {
  const f = fixture(),
    before = f.read();
  await assert.rejects(f.start({ basis: '  ' }), { code: 'VALIDATION' });
  await assert.rejects(f.start({ expectedRevision: 0 }), { code: 'CONFLICT' });
  assert.deepEqual(f.read(), before);
  await f.start();
  const r = f.read().rows[0];
  assert.throws(() => finalizeManualReturn(r, 'w', 'next', 3));
  assert.equal(r.returnToWork.basis, 'Повторная упаковка');
  assert.deepEqual(r.readySnapshot, before.rows[0].readySnapshot);
  assert.equal(r.paused, true);
  assert.equal(r.phase, before.rows[0].phase);
  assert.deepEqual(r.packing, before.rows[0].packing);
  assert.equal(r.sealed, true);
  await assert.rejects(f.start({ expectedRevision: 2 }), { code: 'BLOCKED' });
});
test('отгрузка перепроверяет согласованный список и не может обойти RET', async () => {
  const f = fixture();
  assert.equal((await f.shipments.checkShipment(f.session, f.ship)).ok, true);
  await f.start();
  const active = f.read();
  const result = await f.shipments.checkShipment(f.session, f.ship);
  assert.equal(result.items[0].reason, 'KIT_IN_REWORK');
  await assert.rejects(f.shipments.createShipment(f.session, f.ship), { code: 'CONFLICT' });
  assert.deepEqual(active, f.read());
  const corrupt = f.read();
  corrupt.rows[0].returnToWork.status = 'Завершён';
  f.save(corrupt);
  assert.equal((await f.shipments.checkShipment(f.session, f.ship)).ok, true);
});

test('инженер назначает доработку: отмена до начала сохраняет пломбу, версию и снимок', async () => {
  const f = fixture(['engineer']);
  const before = f.read().rows[0];
  await assert.rejects(f.start({ workerId: '' }), { code: 'VALIDATION' });
  await f.start();
  f.person.id = 'другой';
  const cmd = () => f.api.updateManualReturn({ rowId: 'a', expectedRevision: 2, action: 'cancel' });
  await assert.rejects(cmd(), { code: 'FORBIDDEN' });
  f.person.id = 'p';
  await cmd();
  const row = f.read().rows[0];
  assert.equal(row.returnToWork.status, 'Отменена');
  assert.equal(row.sealed, true);
  assert.deepEqual(row.packing, before.packing);
  assert.deepEqual(row.readySnapshot, before.readySnapshot);
  assert.equal(row.version, before.version);
});

test('новая версия блокирует старт, а деактивированного инициатора может заменить инженер при отмене', async () => {
  const f = fixture();
  await f.start();
  const s = f.read();
  s.templates.push({ ...s.templates[0], id: 't2', version: 2 });
  s.people = [{ id: 'p', active: false, roles: ['rp'], objects: ['o'] }];
  f.save(s);
  Object.assign(f.person, { id: 'w', roles: ['tech'] });
  const req = { rowId: 'a', expectedRevision: 2 };
  await assert.rejects(
    f.api.updateManualReturn({ ...req, action: 'begin' }),
    /Ждём решения инженера по версии шаблона v2/,
  );
  assert.deepEqual(f.read(), s);
  Object.assign(f.person, { id: 'engineer', roles: ['engineer'] });
  await f.api.updateManualReturn({ ...req, action: 'cancel' });
  assert.equal(f.read().rows[0].returnToWork.finishedBy, 'engineer');
  assert.deepEqual(f.read().rows[0].packing, s.rows[0].packing);
});

test('без основания доработку не начать, не отчитаться и не завершить: блокировка WORK_REASON_REQUIRED', async () => {
  const f = fixture();
  await f.start();
  const s = f.read();
  s.rows[0].returnToWork.basis = '   ';
  f.save(s);
  const blocker = reworkBlocker(s, s.rows[0], s.rows[0].returnToWork);
  assert.equal(blocker.code, 'WORK_REASON_REQUIRED');
  assert.equal(blocker.resolver.label, 'администратор или РП');
  assert.deepEqual(blocker.resolver.roles, ['admin', 'rp']);
  Object.assign(f.person, { id: 'w', roles: ['tech'] });
  await assert.rejects(
    f.api.updateManualReturn({ rowId: 'a', expectedRevision: 2, action: 'begin' }),
    {
      code: 'BLOCKED',
      message: /Не указано основание работ/,
    },
  );
  assert.deepEqual(f.read(), s);
  const started = f.read();
  Object.assign(started.rows[0].returnToWork, {
    startedAt: 'x',
    workList: 'Замена S2',
    workTypes: ['Сервисные'],
  });
  started.rows[0].paused = false;
  f.save(started);
  await assert.rejects(
    f.api.updateManualReturn({
      rowId: 'a',
      expectedRevision: 2,
      action: 'report',
      workList: 'Замена S2',
      workTypes: ['Сервисные'],
    }),
    { code: 'BLOCKED', message: /Не указано основание работ/ },
  );
  assert.throws(
    () => finalizeManualReturn(f.read().rows[0], 'w', 'next', 3),
    /Не указано основание работ/,
  );
});

test('доработка: другая активная квартира исполнителя блокирует начало со ссылкой на неё', async () => {
  const f = fixture();
  await f.start();
  const s = f.read();
  s.rows.push({
    id: 'b',
    number: '402',
    obj: 'o',
    tpl: 't',
    version: 1,
    worker: 'w',
    started: true,
  });
  f.save(s);
  const blocker = reworkBlocker(s, s.rows[0], s.rows[0].returnToWork);
  assert.equal(blocker.code, 'OTHER_ACTIVE_APARTMENT');
  assert.equal(blocker.message, 'Сначала завершите или приостановите квартиру 402');
  assert.deepEqual(blocker.resolver.action, { kind: 'openApartment', rowId: 'b', number: '402' });
  Object.assign(f.person, { id: 'w', roles: ['tech'] });
  await assert.rejects(
    f.api.updateManualReturn({ rowId: 'a', expectedRevision: 2, action: 'begin' }),
    {
      code: 'BLOCKED',
      message: 'Сначала завершите или приостановите квартиру 402',
    },
  );
});

test('автор доработки не бывает пустым: имя, справочник, роль, запасная подпись', () => {
  const state = { people: [{ id: 'p1', name: 'Ирина Котова' }] };
  assert.equal(reworkAuthor(state, { byName: ' РП Демо ', by: 'p1' }), 'РП Демо');
  assert.equal(reworkAuthor(state, { byName: '', by: 'p1' }), 'Ирина Котова');
  assert.match(reworkAuthor(state, { by: 'x', byRole: 'rp' }), /\S/);
  assert.equal(reworkAuthor(state, { by: 'x' }), 'Сотрудник интегратора');
});
