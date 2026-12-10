import test from 'node:test';
import assert from 'node:assert/strict';
import { invitationStatus, navigationState } from './resident/invitation-rules.mjs';
import {
  activeChange,
  decideVersion,
  pendingVersionDecision,
  projectTemplateState,
  publishVersion,
  synchronizeUnstarted,
} from './template-versions.mjs';

// Каждая следующая версия добавляет датчик: разница требует работ наладчика (v8.12 commitChange).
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
const decide = (s, choice, reason = '') =>
  decideVersion(s, { role: 'engineer', rowId: 'a1', choice, reason });
const project = (s) => projectTemplateState(s.rows[0], s.templates);

test('versions: three base states and isolation by object/family/publication', () => {
  assert.equal(project(state(apartment({ tpl: null, snapshot: null }))).key, 'none');
  assert.equal(project(state(apartment(), [v(1)])).key, 'applied');
  assert.equal(project(state(apartment({ resident: true }))).key, 'frozen');
  for (const extra of [{ obj: 'o2' }, { family: 'f2' }, { published: false }]) {
    assert.equal(project(state(apartment(), [v(1), v(2, extra)])).key, 'applied');
  }
});

test('versions: started work waits for the latest release decision', () => {
  const s = state(apartment(), [v(1), v(3), v(2)]);
  assert.equal(pendingVersionDecision(s.rows[0], s.templates).version, 3);
  assert.equal(project(s).key, 'decision');
  assert.equal(project(s).blocksFinalization, true);
  assert.equal(synchronizeUnstarted(s, { objectId: 'o1', family: 'f1' }).rows[0].version, 1);
});

test('versions: keep requires reason and only resolves that release', () => {
  assert.throws(() => decide(state(), 'keep', '  '));
  const kept = decide(state(), 'keep', 'Проверенная комплектация');
  assert.equal(project(kept).key, 'keep');
  assert.equal(project(kept).blocksFinalization, false);
  kept.templates.push(v(3));
  assert.equal(project(kept).key, 'decision');
  assert.equal(project(kept).pendingVersion, 3);
});

test('versions: apply schedules real work without changing configuration or kit flags', () => {
  const original = {
    ...state(apartment({ sealed: true, shipped: true, service: true })),
    services: [{ id: 'SRV-1', apt: 'a1', kind: 'request', status: 'На подтверждении' }],
  };
  const before = structuredClone(original);
  const next = decide(original, 'apply');
  assert.equal(project(next).key, 'rework');
  assert.equal(next.rows[0].version, 1);
  assert.equal(next.rows[0].changeWork.target.version, 2);
  assert.deepEqual(
    next.rows[0].changeWork.diff.map((d) => d.label),
    ['Добавить Ws1'],
  );
  assert.equal(next.rows[0].sealed, true);
  assert.equal(next.rows[0].service, true);
  assert.equal(next.services[0].workId, next.rows[0].changeWork.id);
  assert.deepEqual(original, before);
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

test('versions: open service blocks a new linked work (changeGuard «Сначала завершите сервис»)', () => {
  const s = state(apartment({ sealed: true, shipped: true, service: true }));
  assert.throws(() => decide(s, 'apply'), { code: 'CONFLICT' });
});

test('versions: release without fitter intervention is applied without works, keeping results', () => {
  const bound = { Ws1: 'dev-1' };
  const row = apartment({ tpl: 't2', version: 2, snapshot: v(2), bound, checks: { x: 1 } });
  const next = decide(
    state(row, [v(1), v(2), v(3, { positions: v(2).positions, name: 'Новое имя' })]),
    'apply',
  );
  const saved = next.rows[0];
  assert.equal(saved.changeWork, undefined);
  assert.equal(saved.workCase, undefined);
  assert.equal(saved.version, 3);
  assert.equal(saved.tpl, 't3');
  assert.deepEqual(saved.bound, bound);
  assert.deepEqual(saved.checks, { x: 1 });
  assert.equal(saved.started, true);
  assert.equal(saved.versionDecisions.at(-1).withoutWorks, true);
  assert.equal(project(next).key, 'applied');
});

test('versions: a planned, physically unstarted work is replaced by the net work (no queue)', () => {
  const active = decide(state(), 'apply');
  const first = active.rows[0].changeWork.id;
  active.templates.push(v(3));
  assert.equal(project(active).key, 'decision');
  const next = decide(active, 'apply');
  const row = next.rows[0];
  assert.notEqual(row.changeWork.id, first);
  assert.equal(row.changeWork.status, 'Назначена');
  assert.equal(row.changeWork.target.version, 3);
  assert.equal(row.changeWork.source.version, 1);
  assert.deepEqual(
    row.changeWork.diff.map((d) => d.label),
    ['Добавить Ws1', 'Добавить Ws2'],
  );
  assert.equal(row.changeWork.nextTarget, undefined);
  assert.equal(row.changeHistory.at(-1).status, 'Отменена');
  assert.equal(row.changeHistory.at(-1).supersededBy, 't3');
  assert.equal(row.workCase.workId, row.changeWork.id);
  assert.equal(row.version, 1);
  assert.equal(project(next).key, 'rework');
});

test('versions: started work outranked by a release queues continuation only', () => {
  const active = decide(state(), 'apply');
  Object.assign(active.rows[0].changeWork, { status: 'Работы начаты', physicalStarted: true });
  active.templates.push(v(3));
  assert.equal(project(active).key, 'decision');
  const next = decide(active, 'apply');
  assert.equal(project(next).key, 'rework');
  assert.equal(project(next).continuation, 3);
  assert.equal(next.rows[0].changeWork.id, active.rows[0].changeWork.id);
  assert.equal(next.rows[0].changeWork.target.version, 2);
  assert.equal(next.rows[0].version, 1);
  assert.equal(next.rows[0].changeWork.nextTarget.template.version, 3);
  assert.equal(next.rows[0].versionDecisions.at(-1).queued, true);
});

test('versions: no version decision while a template replacement is active (v8.12)', () => {
  const work = { id: 'tw1', kind: 'replace', status: 'Применена', source: v(1), target: v(2) };
  const row = apartment({ tpl: 't2', version: 2, snapshot: v(2), changeWork: work });
  assert.equal(pendingVersionDecision(row, [v(1), v(2), v(3)]), null);
});

test('versions: keeping a later release does not cancel already agreed work', () => {
  const active = decide(state(), 'apply');
  active.templates.push(v(3));
  const next = decide(active, 'keep', 'Продолжаем согласованную доработку');
  assert.equal(project(next).key, 'rework');
  assert.equal(project(next).blocksFinalization, true);
});

test('versions: replacement derives from an active job, not from a kit rework flag', () => {
  const row = apartment({
    changeWork: { kind: 'replace', status: 'Назначена', source: v(1), target: v(2) },
  });
  assert.equal(project(state(row)).key, 'replacement');
  assert.equal(project(state(apartment({ rework: true }), [v(1)])).key, 'applied');
  for (const status of ['Завершена', 'Отменена']) {
    assert.equal(activeChange({ changeWork: { status } }), false);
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
    { changeWork: { id: 'w', status: 'Назначена' } },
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

test('versions: engineering rights and resident freeze are enforced by domain operations', () => {
  for (const role of ['admin', 'rp', 'tech']) {
    assert.throws(() => decideVersion(state(), { role, rowId: 'a1', choice: 'apply' }));
    assert.throws(() => publishVersion(state(), { role, templateId: 't2' }));
  }
  assert.throws(() => decide(state(apartment({ resident: true })), 'apply'));
  assert.throws(() => publishVersion(state(), { role: 'engineer', templateId: 't2' }));
});

test('versions: operation results own their snapshots and use collision-free work IDs', () => {
  const s = state();
  s.rows.push(apartment({ id: 'a2', changeWork: { id: 'tw1', status: 'Завершена' } }));
  const next = decide(s, 'apply');
  assert.equal(next.rows[0].changeWork.id, 'tw2');
  next.rows[0].changeWork.target.name = 'Изменённый снимок';
  assert.equal(s.templates[1].name, 'Шаблон');
  assert.equal(next.templates[1].name, 'Шаблон');
  const request = { role: 'engineer', rowId: 'a1', choice: 'keep', reason: 7 };
  assert.throws(() => decideVersion(s, request));
});
