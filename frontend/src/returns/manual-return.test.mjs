import test from 'node:test';
import assert from 'node:assert/strict';
import { createManualReturns, finalizeManualReturn } from './manual-return.mjs';
import { createShipmentService } from '../shipments_service/shipment-api.mjs';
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
    start: (extra = {}) =>
      api.startManualReturn({
        rowId: 'a',
        expectedRevision: 1,
        basis: '  Повторная упаковка  ',
        ...extra,
      }),
  };
}

for (const [label, roles, changes, proof, code] of [
  ['наладчик', ['tech'], {}, true, 'FORBIDDEN'],
  ['инженер', ['engineer'], {}, true, 'FORBIDDEN'],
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
  assert.equal(r.phase, 'packing');
  assert.equal(r.packing, undefined);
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
  assert.equal((await f.shipments.checkShipment(f.session, f.ship)).items[0].reason, 'NOT_SEALED');
});
