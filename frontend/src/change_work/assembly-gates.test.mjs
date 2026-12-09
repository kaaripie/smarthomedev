import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headStageDemoState } from '../demo/head-stage-api.mjs';
import { devicePairingReason } from '../api/device-pairing.mjs';
import { workSessionReason } from '../api/work-session.mjs';
import { headBindingReason } from '../api/head-binding.mjs';
import { assemblyStage } from '../assembly-route.mjs';

// Один предикат для маршрута мастера и серверных причин UC-06/07/08 (поиск, настройки, проверки
// идут через devicePairingReason → workSessionReason).
const SEPARATE = 'Работы по изменению и сервису выполняются в отдельном контексте';

function fixture(status, { workId = 'tw1', phase = 'devices' } = {}) {
  const state = headStageDemoState(5);
  const row = state.rows.find((r) => r.id === 'a3');
  row.started = true;
  row.paused = false;
  row.phase = phase;
  row.changeWork = {
    id: 'tw1',
    kind: 'replace',
    status,
    source: structuredClone(row.snapshot),
    target: structuredClone(row.snapshot),
    diff: [],
    returned: {},
    checks: {},
  };
  row.workCase = { id: 'wc-tw1', rowId: row.id, workId, kind: 'assembly', status: 'В работе' };
  return { state, row, actor: row.worker };
}

test('UC-12: применённая собственная работа открывает мастер и серверные действия этапов', () => {
  const f = fixture('Применена');
  assert.equal(assemblyStage(f.row), 'devices');
  assert.equal(workSessionReason(f.state, f.row, f.actor, 'pause'), '');
  assert.equal(devicePairingReason(f.state, f.row, f.actor), '');
  const heads = fixture('Применена', { phase: 'heads' });
  assert.equal(headBindingReason(heads.state, heads.row, heads.actor), '');
});

test('UC-12: неприменённая или чужая работа закрывает и маршрут, и сервер с прежним текстом', () => {
  for (const f of [
    fixture('Назначена'),
    fixture('Работы начаты'),
    fixture('Применена', { workId: 'other' }),
  ]) {
    assert.equal(assemblyStage(f.row), null);
    assert.equal(workSessionReason(f.state, f.row, f.actor, 'pause'), SEPARATE);
    assert.equal(devicePairingReason(f.state, f.row, f.actor), SEPARATE);
  }
});
