import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalizeChangeWork } from './engine.mjs';

const tpl = (id, version) => ({
  id,
  obj: 'o1',
  family: 'f',
  version,
  published: true,
  positions: [],
});
const gate = { positionsComplete: true, finalReady: true, extras: 0 };
function row(extra = {}) {
  return {
    id: 'a1',
    obj: 'o1',
    tpl: 't2',
    version: 1,
    snapshot: tpl('t2', 1),
    worker: 'w1',
    started: true,
    sealed: true,
    rework: true,
    changeWork: {
      id: 'tw1',
      kind: 'replace',
      status: 'Применена',
      technicalComplete: true,
      source: tpl('t1', 1),
      target: tpl('t2', 1),
    },
    workCase: { id: 'wc-tw1', kind: 'rework', workId: 'tw1', status: 'В работе' },
    returnToWork: { id: 'RET-1', status: 'Активен', auto: true, workId: 'tw1' },
    ...extra,
  };
}

test('finalize после пломбы закрывает работу, контекст доработки и автоматический возврат', () => {
  const r = row();
  assert.equal(finalizeChangeWork({ rows: [r], services: [] }, r, { at: 'T', gate }), true);
  assert.equal(r.changeWork.status, 'Завершена');
  assert.equal(r.workCase, undefined);
  assert.equal(r.rework, undefined);
  assert.equal(r.workCaseHistory.at(-1).status, 'Завершена');
  assert.equal(r.returnToWork.status, 'Завершён');
  assert.equal(r.returnHistory.length, 1);
  assert.equal(r.started, false);
});

test('finalize не срабатывает: продолжение, решение по версии, без пломбы, неполный gate', () => {
  const cases = [
    row({ changeWork: { ...row().changeWork, nextTarget: { template: tpl('t2', 2) } } }),
    row({ sealed: false }),
    row({ changeWork: { ...row().changeWork, technicalComplete: false } }),
  ];
  for (const r of cases) {
    const before = structuredClone(r);
    assert.equal(finalizeChangeWork({ rows: [r], services: [] }, r, { at: 'T', gate }), false);
    assert.deepEqual(r, before);
  }
  const r = row();
  const before = structuredClone(r);
  assert.equal(finalizeChangeWork({ rows: [r] }, r, { at: 'T', gate, pending: true }), false);
  assert.equal(
    finalizeChangeWork({ rows: [r] }, r, { at: 'T', gate: { ...gate, finalReady: false } }),
    false,
  );
  assert.deepEqual(r, before);
});
