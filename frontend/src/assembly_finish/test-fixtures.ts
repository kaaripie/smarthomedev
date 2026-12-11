import { initialRegistryState } from '../demo/initial-state.ts';
import {
  emptyFinalResults,
  finalCheckRows,
  recordScenarioRun,
  setFinalCheck,
  setFinalCount,
} from './final-checks.ts';

export function kitFixture(overrides = {}) {
  return {
    templateId: 't1',
    version: 2,
    logicalCount: 4,
    positions: [
      { code: 'H1', type: 'head-speaker' },
      { code: 'S1', type: 'switch' },
      { code: 'Ws1', type: 'leak' },
    ],
    bound: { H1: 'DEV-H1', S1: 'DEV-S1', Ws1: 'DEV-W1' },
    extras: 0,
    scenarios: [
      {
        id: 'sc1',
        name: 'Выход из дома',
        mode: 'Облачный',
        conditions: [{ kind: 'phrase', text: 'мы уходим' }],
        actions: [{ kind: 'device', device: 'S1', command: 'off' }],
      },
      {
        id: 'sc2',
        name: 'Ночь',
        mode: 'Локальный',
        conditions: [{ kind: 'device', device: 'Ws1', state: 'leak' }],
        actions: [{ kind: 'device', device: 'S1', command: 'on' }],
      },
    ],
    engineerChecks: [
      { id: 'x1', title: 'Проверить индикацию S1', text: 'Индикатор горит', mode: 'additional' },
    ],
    ...overrides,
  };
}

export const ctx = { active: true, actor: 'tech', now: '2026-12-08T10:00:00.000Z' };
export const sent = { accepted: true, operationId: 'op-1' };

export function passAll(
  kit: Parameters<typeof finalCheckRows>[0] & { positions: unknown[] },
  results = emptyFinalResults(),
) {
  let r = setFinalCount(kit, results, String(kit.positions.length), ctx).results;
  for (const row of finalCheckRows(kit)) {
    if (row.kind === 'scenario') r = recordScenarioRun(kit, r, row.key, ctx, sent).results;
    r = setFinalCheck(kit, r, row.key, true, ctx).results;
  }
  return r;
}

export const T0 = Date.parse('2026-12-08T10:00:00.000Z');

export function finishDemoState() {
  const state = initialRegistryState();
  state.revision = 5;
  // В сидовом состоянии квартира a3 есть и у неё есть снимок шаблона.
  const row = state.rows.find((item) => item.id === 'a3')!;
  Object.assign(row.snapshot!, {
    rooms: [{ id: 'r1', name: 'Кухня' }],
    positions: [
      { code: 'H1', type: 'head-speaker', model: 'speaker', name: 'Колонка', room: 'r1' },
      { code: 'S1', type: 'S', model: 'SBDV-00197-white', name: 'Свет', parent: 'H1', room: 'r1' },
      { code: 'Ws1', type: 'Ws', model: 'SBDV-00154', name: 'Протечка', parent: 'H1', room: 'r1' },
    ],
    scenarios: [
      {
        id: 's1',
        name: 'Выход из дома',
        mode: 'Облачный',
        conditions: [{ kind: 'phrase', text: 'мы уходим' }],
        actions: [
          { kind: 'device', device: 'S1', command: 'off' },
          { kind: 'push', text: 'Свет выключен' },
        ],
      },
      {
        id: 's2',
        name: 'Протечка',
        mode: 'Локальный',
        conditions: [
          { kind: 'device', device: 'Ws1', property: 'leak', operator: 'eq', value: 'detected' },
        ],
        actions: [{ kind: 'device', device: 'S1', command: 'on' }],
      },
    ],
    engineerChecks: [{ id: 'x1', title: 'Индикация S1', text: 'Горит', mode: 'additional' }],
  });
  Object.assign(row, {
    worker: 'w1',
    started: true,
    paused: false,
    phase: 'tests',
    assemblyStart: { actorId: 'w1', at: new Date(T0).toISOString() },
    headStageHistory: [
      { from: 'heads', to: 'devices', actorId: 'w1', at: new Date(T0).toISOString() },
    ],
    deviceStageHistory: [
      { from: 'devices', to: 'tests', actorId: 'w1', at: new Date(T0).toISOString() },
    ],
    bound: { H1: 'dev-h1', S1: 'dev-s1', Ws1: 'dev-w1' },
    headBindings: {
      H1: { status: 'confirmed', deviceId: 'dev-h1', sn: 'SN-H1', model: 'speaker' },
    },
    deviceBindings: {
      S1: { deviceId: 'dev-s1', sn: 'SN-S1', model: 'SBDV-00197-white' },
      Ws1: { deviceId: 'dev-w1', sn: 'SN-W1', model: 'SBDV-00154' },
    },
  });
  return state;
}
