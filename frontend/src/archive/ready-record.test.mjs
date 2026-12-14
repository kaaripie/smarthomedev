import test from 'node:test';
import assert from 'node:assert/strict';
import { captureReadyRecord } from './ready-record.ts';

test('снимок готовности хранит группы той же версии, что и состав (только имя и участники)', () => {
  const row = {
    id: 'a1',
    obj: 'o1',
    number: '101',
    snapshot: {
      name: 'Однокомнатная',
      version: 3,
      rooms: [{ id: 'r1', name: 'Гостиная' }],
      positions: [{ code: 'S1', type: 'switch', room: 'r1', channels: [] }],
      groups: [{ id: 'g1', name: 'Свет', room: 'r1', type: 'switch', members: ['S1~1', 'S2'] }],
    },
  };
  const record = captureReadyRecord({ row, at: '2026-12-14T10:00:00.000Z' });
  assert.deepEqual(record.groups, [{ name: 'Свет', members: ['S1~1', 'S2'] }]);
  assert.equal(record.version, '3');
  row.snapshot.groups[0].name = 'Изменено';
  assert.equal(record.groups[0].name, 'Свет', 'снимок не зависит от живого шаблона');
  assert.deepEqual(
    captureReadyRecord({ row: { ...row, snapshot: { positions: [] } }, at: 'x' }).groups,
    [],
  );
});
