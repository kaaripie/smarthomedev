import test from 'node:test';
import assert from 'node:assert/strict';
import { decisionTarget } from './decision-view.mjs';

const current = { id: 'old', obj: 'o1', family: 'f1', version: 2, published: true };
const target = { ...current, id: 'new', version: 3 };
const row = {
  obj: 'o1',
  snapshot: current,
  templateState: { key: 'decision', pendingVersion: 3 },
};

test('decision UI: only exact published object, family and pending version match', () => {
  assert.equal(decisionTarget(row, [target]), target);
  for (const patch of [
    { obj: 'o2' },
    { family: 'f2' },
    { version: 4 },
    { published: false },
  ]) {
    assert.equal(decisionTarget(row, [{ ...target, ...patch }]), null);
  }
  assert.equal(decisionTarget({ ...row, resident: true }, [target]), null);
  assert.equal(decisionTarget({ ...row, templateState: { key: 'keep' } }, [target]), null);
  assert.equal(decisionTarget(null, [target]), null);
});

test('decision UI: active replacement uses its target family', () => {
  const other = { ...target, id: 'other', family: 'f2' };
  const changed = {
    ...row,
    changeWork: { status: 'Назначена', target: { ...other, version: 2 } },
  };
  assert.equal(decisionTarget(changed, [target, other]), other);
  const next = { ...other, id: 'next', version: 4 };
  changed.changeWork.nextTarget = { template: other };
  changed.templateState = { key: 'decision', pendingVersion: 4 };
  assert.equal(decisionTarget(changed, [target, next]), next);
});

test('decision UI: completed work does not replace the current family reference', () => {
  const changed = {
    ...row,
    changeWork: { status: 'Завершена', target: { ...target, family: 'f2' } },
  };
  assert.equal(decisionTarget(changed, [target]), target);
});
