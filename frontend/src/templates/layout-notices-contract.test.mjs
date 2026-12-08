import assert from 'node:assert/strict';
import test from 'node:test';
import { validateRegistry } from '../api/http-application.mjs';

const updated = {
  kind: 'updated',
  rowId: 'a1',
  title: 'Размещение обновлено до v2.1',
  at: '2026-02-01T10:00:00.000Z',
  summary: ['Размер ярлыков: M → L'],
  text: 'Основание: …',
  action: 'Понятно',
};
const pending = {
  kind: 'pending',
  rowId: 'a2',
  title: 'В шаблоне вышла…',
  text: ', в этом комплекте — v2.',
};
const body = (rows, role = 'engineer') => ({
  revision: 1,
  rows,
  templates: [],
  workers: [],
  roles: { [role]: 'Роль' },
  stages: {},
  capabilities: { [role]: { template: false, worker: false } },
});
const ok = (rows, role = 'engineer') => validateRegistry(body(rows, role), { role });
const bad = (rows, role) => assert.throws(() => ok(rows, role), undefined, JSON.stringify(rows));

test('HTTP /registry: layoutNotices fail-closed по форме DTO и стороне', () => {
  ok([{ id: 'a1', number: '1' }]);
  ok([{ id: 'a1', number: '1', layoutNotices: [updated] }]);
  ok([{ id: 'a2', number: '2', shipped: true, layoutNotices: [pending] }]);
  ok([{ id: 'a2', number: '2', shipped: true, layoutNotices: [] }], 'dev');
  bad([{ id: 'a2', number: '2', shipped: true, layoutNotices: [pending] }], 'dev');
  bad([{ id: 'a2', number: '2', shipped: true, layoutNotices: [pending] }], 'manager');
  bad([{ id: 'a1', number: '1', layoutNotices: {} }]);
  bad([{ id: 'a1', number: '1', layoutNotices: [{ ...updated, rowId: 'a9' }] }]);
  bad([{ id: 'a1', number: '1', layoutNotices: [{ ...updated, kind: 'other' }] }]);
  bad([{ id: 'a1', number: '1', layoutNotices: [{ ...updated, at: 'вчера' }] }]);
  bad([{ id: 'a1', number: '1', sealed: true, layoutNotices: [{ ...updated }] }]);
  bad([{ id: 'a2', number: '2', layoutNotices: [{ ...pending, rowId: 'a2' }] }]);
  bad([
    { id: 'a2', number: '2', shipped: true, layoutNotices: [{ ...pending, action: 'Понятно' }] },
  ]);
});
