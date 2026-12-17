import test from 'node:test';
import assert from 'node:assert/strict';
import { invitationStatus, navigationState } from './resident/invitation-rules.ts';
import {
  mayAutoUpdate,
  projectTemplateState,
  publishVersion,
  synchronizeUnstarted,
} from './template-versions.ts';

// Каждая следующая версия добавляет датчик.
const v = (version, extra = {}) => ({
  id: `t${version}`,
  obj: 'o1',
  family: 'f1',
  name: 'Шаблон',
  version,
  published: true,
  positions: Array.from({ length: version - 1 }, (_, i) => ({
    code: `Ws${i + 1}`,
    type: 'Ws',
    model: 'SBDV-00154',
    parent: '',
    room: 'r1',
    name: `Датчик ${i + 1}`,
  })),
  ...extra,
});
const apartment = (extra = {}) => ({
  id: 'a1',
  obj: 'o1',
  tpl: 't1',
  version: 1,
  snapshot: v(1),
  started: true,
  ...extra,
});
const state = (row = apartment(), templates = [v(1), v(2)]) => ({ rows: [row], templates });
const project = (s) => projectTemplateState(s.rows[0], s.templates);

test('versions: three base states and isolation by object/family/publication', () => {
  assert.equal(project(state(apartment({ tpl: null, snapshot: null }))).key, 'none');
  assert.equal(project(state(apartment(), [v(1)])).key, 'applied');
  assert.equal(project(state(apartment({ resident: true }))).key, 'frozen');
  for (const extra of [{ obj: 'o2' }, { family: 'f2' }, { published: false }]) {
    assert.equal(project(state(apartment(), [v(1), v(2, extra)])).key, 'applied');
  }
});

test('Р-133: начатые, собранные и возвращённые комплекты остаются на своей версии', () => {
  for (const extra of [
    { started: true },
    { started: true, paused: true },
    { sealed: true },
    { sealed: true, shipped: true },
    { started: true, workCase: { kind: 'return', status: 'В работе' } },
  ]) {
    const s = state(apartment({ started: false, ...extra }), [v(1), v(2, { published: false })]);
    const next = publishVersion(s, { role: 'engineer', templateId: 't2' });
    assert.equal(next.rows[0].version, 1, JSON.stringify(extra));
    assert.equal(next.rows[0].snapshot.version, 1);
    assert.equal(project(next).key, 'applied');
    assert.equal(project(next).version, 1);
  }
});

test('Р-133: К1–К2 идут за последней версией, версия фиксируется при начале сборки', () => {
  const row = apartment({ started: false });
  assert.equal(mayAutoUpdate(row), true);
  assert.equal(mayAutoUpdate({ ...row, started: true }), false);
  assert.equal(mayAutoUpdate({ ...row, resident: true }), false);
  assert.equal(mayAutoUpdate(row, [{ id: 'S1', apt: 'a1', status: 'Работы начаты' }]), false);
  const s = state(row, [v(1), v(2, { published: false }), v(3, { published: false })]);
  const v2 = publishVersion(s, { role: 'engineer', templateId: 't2' });
  assert.equal(v2.rows[0].version, 2);
  v2.rows[0].started = true;
  const v3 = publishVersion(v2, { role: 'engineer', templateId: 't3' });
  assert.equal(v3.rows[0].version, 2);
  assert.equal(v3.rows[0].snapshot.positions.length, 1);
});

test('versions: publication is engineering-only and needs a growing draft version', () => {
  for (const role of ['admin', 'rp', 'tech']) {
    const s = state(apartment(), [v(1), v(2, { published: false })]);
    assert.throws(() => publishVersion(s, { role, templateId: 't2' }));
  }
  assert.throws(() => publishVersion(state(), { role: 'engineer', templateId: 't2' }), /черновик/);
  const back = state(apartment(), [v(2), { ...v(1), id: 'tx', published: false }]);
  assert.throws(() => publishVersion(back, { role: 'engineer', templateId: 'tx' }), /возрастать/);
});
test('новая версия не приостанавливает приглашение, открытый сервис приостанавливает без продления', () => {
  const row = apartment({ started: false, sealed: true, shipped: true });
  const invitation = { expiresAt: '2026-01-02T00:00:00Z' };
  const now = Date.parse('2026-01-01T00:00:00Z');
  for (const [service, status, page] of [
    [false, 'active', 'NP-30'],
    [true, 'suspended_service', 'NP-20'],
    [false, 'active', 'NP-30'],
  ]) {
    row.service = service;
    assert.equal(invitationStatus(row, invitation, [v(1), v(2)], now).key, status);
    assert.equal(navigationState(row, invitation, [v(1), v(2)], now), page);
    assert.equal(invitation.expiresAt, '2026-01-02T00:00:00Z');
  }
});

test('versions: publication updates only unstarted apartments with a valid assigned family', () => {
  const s = state(apartment({ started: false }), [v(1), v(2, { published: false })]);
  const next = publishVersion(s, { role: 'engineer', templateId: 't2' });
  assert.equal(next.rows[0].version, 2);
  assert.equal(project(next).key, 'applied');
  assert.equal(s.templates[1].published, false);
  const blockedFlags = [
    { sealed: true },
    { resident: true },
    { service: true },
    { bound: { H1: 'd' } },
    { workflow: { steps: { power: true } } },
  ];
  for (const extra of blockedFlags) {
    const blocked = { ...s, rows: [apartment({ started: false, ...extra })] };
    const result = publishVersion(blocked, { role: 'engineer', templateId: 't2' });
    assert.deepEqual(result.rows[0], blocked.rows[0], JSON.stringify(extra));
  }
  // 8.12 commitPublish: paused/pending отдельно не проверяются (всегда идут вместе со started).
  for (const extra of [{ pending: true }, { paused: true }]) {
    const free = { ...s, rows: [apartment({ started: false, ...extra })] };
    assert.equal(publishVersion(free, { role: 'engineer', templateId: 't2' }).rows[0].version, 2);
  }
  // serviceFor: открытая заявка журнала без флага на строке блокирует, закрытая – нет.
  const journal = (status) => ({
    ...s,
    rows: [apartment({ started: false })],
    services: [{ id: 'S1', apt: 'a1', status }],
  });
  assert.equal(
    publishVersion(journal('На подтверждении'), { role: 'engineer', templateId: 't2' }).rows[0]
      .version,
    1,
  );
  assert.equal(
    publishVersion(journal('Закрыто'), { role: 'engineer', templateId: 't2' }).rows[0].version,
    2,
  );
  // Закрытая прежняя проекция на строке не скрывает новую открытую заявку журнала.
  const mixed = journal('Работы начаты');
  mixed.rows = [apartment({ started: false, service: { status: 'Закрыто' } })];
  const kept = publishVersion(mixed, { role: 'engineer', templateId: 't2' });
  assert.deepEqual(kept.rows[0], mixed.rows[0]);
  const legacyClosed = journal('Закрыто');
  legacyClosed.rows = [apartment({ started: false, service: { status: 'Закрыто' } })];
  assert.equal(
    publishVersion(legacyClosed, { role: 'engineer', templateId: 't2' }).rows[0].version,
    2,
  );
});

test('versions: synchronizeUnstarted is scoped to the published object and family', () => {
  const other = (id, obj, family) => ({
    ...v(1, { id: `${id}-1`, obj, family }),
  });
  const s = state(apartment({ started: false }), [v(1), v(2, { published: false })]);
  const foreign = [other('x', 'o2', 'f1'), v(2, { id: 'x-2', obj: 'o2', family: 'f1' })];
  const sibling = [other('y', 'o1', 'f2'), v(2, { id: 'y-2', obj: 'o1', family: 'f2' })];
  s.templates.push(...foreign, ...sibling);
  const stale = (id, tpl) => {
    const t = s.templates.find((item) => item.id === tpl);
    return apartment({
      id,
      obj: t.obj,
      tpl,
      version: 1,
      snapshot: structuredClone(t),
      started: false,
    });
  };
  s.rows.push(stale('a-foreign', 'x-1'), stale('a-sibling', 'y-1'));
  const next = publishVersion(s, { role: 'engineer', templateId: 't2' });
  assert.equal(next.rows[0].version, 2);
  assert.deepEqual(next.rows[1], s.rows[1]);
  assert.deepEqual(next.rows[2], s.rows[2]);
  assert.throws(() => synchronizeUnstarted(s, {}), /Не указан объект или семейство/);
});
