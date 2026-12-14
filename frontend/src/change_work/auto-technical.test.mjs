import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reconcileUpdateTechnical } from './auto-technical.ts';

function fixture() {
  const row = {
    tpl: 'next',
    worker: 'w1',
    changeWork: {
      kind: 'update',
      reason: 'Новая версия шаблона: добавлена проверка датчика',
      status: 'Применена',
      target: { id: 'next' },
      tasks: ['проверка'],
      checks: { 0: true },
    },
  };
  const gate = {
    active: true,
    validTemplate: true,
    stepsDone: { prep: true, heads: true, devices: true, tests: true },
    positionsComplete: true,
    extras: 0,
    finalReady: true,
    failuresCount: 0,
  };
  return {
    row,
    gate,
    run: (id = 'w1') =>
      reconcileUpdateTechnical({ workers: [{ id: 'w1' }] }, row, id, { gate }, 'T'),
  };
}

test('update: только завершённая повторная проверка и отмеченные задачи открывают упаковку', () => {
  for (const change of [
    ({ row }) => {
      row.changeWork.checks = {};
    },
    ({ row }) => {
      row.changeWork.nextTarget = {};
    },
    ({ row }) => {
      row.worker = 'w2';
    },
    ({ row }) => {
      row.changeWork.status = 'Назначена';
    },
    ({ row }) => {
      row.changeWork.target.id = 'other';
    },
    ({ gate }) => {
      gate.stepsDone.heads = false;
    },
    ({ gate }) => {
      gate.stepsDone.tests = false;
    },
    ({ gate }) => {
      gate.finalStageBlock = 'ожидается решение';
    },
    ({ gate }) => {
      gate.extras = 1;
    },
    ({ gate }) => {
      gate.failuresCount = 1;
    },
    ({ gate }) => {
      gate.positionsComplete = false;
    },
  ]) {
    const f = fixture();
    change(f);
    f.run();
    assert.notEqual(f.row.changeWork.technicalComplete, true);
  }
  const f = fixture();
  f.run();
  assert.equal(f.row.changeWork.technicalCompletedAt, 'T');
  f.gate.finalReady = false;
  f.run();
  assert.equal(f.row.changeWork.technicalComplete, false);
  assert.equal(f.row.changeWork.technicalCompletedAt, undefined);
});
