import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invalidateFinish, serviceWork } from '../assembly_finish/projection.mjs';

// proto serviceWork: только начатая сервисная заявка; UC-12 до отгрузки — обычная упаковка с фото.
test('UC-12: unshipped change work case is not service work for packing', () => {
  const at = (kind, status = 'В работе') => ({ workCase: { kind, status, workId: 'cw-1' } });
  assert.equal(serviceWork(at('service')), true);
  assert.equal(serviceWork(at('service', 'Ожидает начала')), false);
  assert.equal(serviceWork(at('assembly')), false);
  assert.equal(serviceWork(at('rework')), false);
  assert.equal(serviceWork({}), false);
  // Отгруженный update (proto: shipped && update && Работы начаты|Применена): в IC6 это всегда
  // связанная сервисная заявка → workCase kind 'service'.
  for (const status of ['Работы начаты', 'Применена']) {
    const shipped = { shipped: true, ...at('service'), changeWork: { kind: 'update', status } };
    assert.equal(serviceWork(shipped), true);
  }
  const unshipped = { ...at('rework'), changeWork: { kind: 'update', status: 'Применена' } };
  assert.equal(serviceWork(unshipped), false);
  const row = { ...at('assembly'), finalChecks: {}, packing: { checks: { pack0: {} } } };
  invalidateFinish(row);
  assert.equal(row.packing, undefined);
  const service = { ...at('service'), finalChecks: {}, packing: { checks: { pack0: {} } } };
  invalidateFinish(service);
  assert.deepEqual(service.packing, { checks: { pack0: {} } });
});
