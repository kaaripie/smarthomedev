import test from 'node:test';
import assert from 'node:assert/strict';
import { finishFlowAdapter } from '../api/device-pairing.mjs';
import { assemblyCompletionBlocker } from './completion.mjs';
import { assemblyFinishView, finishFlowAdapterFrom, finishGate } from './projection.mjs';
import { finishDemoState, T0 } from './test-fixtures.mjs';
import { createAssemblyFinishMethods, demoScenarioRunner } from './methods.mjs';
import { createMemoryPhotoBlobs } from './photo-blobs.mjs';

// Защитные классы мастера на реальном адаптере UC-08 (не на тестовом defaultFlowAdapter).
const flow = finishFlowAdapterFrom(finishFlowAdapter);
const a3 = (state) => state.rows.find((r) => r.id === 'a3');

test('поддельные deviceChecks {done:true} не засчитывают позиции: ни упаковки, ни пломбы', () => {
  const state = finishDemoState();
  const row = a3(state);
  row.deviceChecks = { S1: { done: true }, Ws1: { done: true } };
  const g = finishGate(state, row, 'w1', flow);
  assert.equal(g.gate.positionsComplete, false);
  const view = assemblyFinishView(state, row, 'w1', flow);
  assert.ok(
    view.tests.blockers.includes('Завершите назначение, маркировку и проверку каждой позиции'),
  );
  row.sealed = true;
  row.phase = null;
  assert.notEqual(assemblyCompletionBlocker(row, state, flow), '');
});

test('нет записи о начале сборки: строки выключены с явной причиной, доступ не расширяется', () => {
  const state = finishDemoState();
  const row = a3(state);
  delete row.assemblyStart;
  const g = finishGate(state, row, 'w1', flow);
  assert.equal(g.first, 'prep');
  assert.equal(g.testsActive, false);
  const view = assemblyFinishView(state, row, 'w1', flow);
  assert.match(view.reason, /Сначала подтвердите шаг «Подготовка»/);
  assert.equal(view.tests.active, false);
  // Чужой наладчик причину шага не получает: срабатывает обычный отказ сессии.
  const other = assemblyFinishView(state, row, 'w2', flow);
  assert.doesNotMatch(other.reason || '', /Подготовка/);
});

test('поддельные deviceChecks: все итоговые строки подтверждены, но этап не закрывается', async () => {
  let current = finishDemoState();
  a3(current).deviceChecks = { S1: { done: true }, Ws1: { done: true } };
  let clock = T0 + 60_000;
  const api = createAssemblyFinishMethods({
    photos: createMemoryPhotoBlobs(),
    read: () => structuredClone(current),
    save: (next) => {
      current = structuredClone(next);
    },
    ApiError: class extends Error {},
    flow,
    scenarioRunner: demoScenarioRunner,
    now: () => new Date((clock += 1000)).toISOString(),
  });
  const view = () => assemblyFinishView(current, a3(current), 'w1', flow);
  const base = (extra = {}) => ({
    role: 'tech',
    actorId: 'w1',
    rowId: 'a3',
    expectedRevision: current.revision,
    contextToken: view().contextToken,
    ...extra,
  });
  await api.setFinalCount(base({ value: '3' }));
  for (const r of view().tests.rows) {
    if (r.kind === 'scenario') await api.runFinalScenario(base({ key: r.key }));
    await api.setFinalCheck(base({ key: r.key, value: true }));
  }
  assert.equal(a3(current).phase, 'tests');
  assert.equal(a3(current).finishHistory, undefined);
  assert.equal(a3(current).sealed, undefined);
  assert.ok(
    view().tests.blockers.includes('Завершите назначение, маркировку и проверку каждой позиции'),
  );
});
