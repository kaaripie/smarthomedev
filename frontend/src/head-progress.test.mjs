import test from 'node:test';
import assert from 'node:assert/strict';
import { headProgress } from './head-progress.mjs';

test('each Hn reports the first unfinished business action without changing its input', () => {
  const items = [
    { code: 'H1' },
    { code: 'H2', token: 'b2' },
    { code: 'H3', token: 'b3', verified: true },
    { code: 'H4', token: 'b4', verified: true, marked: true },
  ];
  const before = structuredClone(items);
  const progress = headProgress(items);
  assert.deepEqual(progress, {
    valid: true,
    total: 4,
    bound: 3,
    verified: 2,
    marked: 1,
    remaining: [
      { code: 'H1', action: 'Подтвердить привязку экземпляра' },
      { code: 'H2', action: 'Сверить модель и S/N с корпусом' },
      { code: 'H3', action: 'Подтвердить маркировку устройства и слота' },
    ],
  });
  assert.deepEqual(items, before);
});

test('old verification and marking do not count without a current binding token', () => {
  const progress = headProgress([{ code: 'H1', verified: true, marked: true }]);
  assert.equal(progress.bound, 0);
  assert.equal(progress.verified, 0);
  assert.equal(progress.marked, 0);
});

test('marking without current verification does not count', () => {
  const progress = headProgress([{ code: 'H1', token: 'binding', marked: true }]);
  assert.equal(progress.bound, 1);
  assert.equal(progress.verified, 0);
  assert.equal(progress.marked, 0);
});

test('empty composition does not imply a completed stage', () => {
  const progress = headProgress([]);
  assert.equal(progress.total, 0);
  assert.equal(Object.hasOwn(progress, 'complete'), false);
});

for (const items of [null, [{}], [{ code: 'H1' }, { code: 'H1' }]]) {
  test(`invalid or duplicate composition is rejected: ${JSON.stringify(items)}`, () => {
    assert.equal(headProgress(items).valid, false);
  });
}
