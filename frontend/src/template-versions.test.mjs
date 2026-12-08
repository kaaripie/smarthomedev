import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activeChange,
  decideVersion,
  pendingVersionDecision,
  projectTemplateState,
  publishVersion,
  synchronizeUnstarted,
} from './template-versions.mjs';

const v = (version, extra = {}) => ({
  id: `t${version}`,
  obj: 'o1',
  family: 'f1',
  name: 'Шаблон',
  version,
  published: true,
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
  assert.equal(synchronizeUnstarted(s).rows[0].version, 1);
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
  const original = state(apartment({ sealed: true, shipped: true, service: true }));
  const before = structuredClone(original);
  const next = decide(original, 'apply');
  assert.equal(project(next).key, 'rework');
  assert.equal(next.rows[0].version, 1);
  assert.equal(next.rows[0].changeWork.target.version, 2);
  assert.equal(next.rows[0].sealed, true);
  assert.equal(next.rows[0].service, true);
  assert.deepEqual(original, before);
});

test('versions: new release outranks active work; agreement queues continuation only', () => {
  const active = decide(state(), 'apply');
  active.templates.push(v(3));
  assert.equal(project(active).key, 'decision');
  const next = decide(active, 'apply');
  assert.equal(project(next).key, 'rework');
  assert.equal(project(next).continuation, 3);
  assert.equal(next.rows[0].changeWork.target.version, 2);
  assert.equal(next.rows[0].version, 1);
  assert.equal(next.rows[0].changeWork.nextTarget.template.version, 3);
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
  const blockedFlags = [{ sealed: true }, { resident: true }, { pending: true }, { service: true }];
  for (const extra of blockedFlags) {
    const blocked = { ...s, rows: [apartment({ started: false, ...extra })] };
    const result = publishVersion(blocked, { role: 'engineer', templateId: 't2' });
    assert.equal(result.rows[0].version, 1);
  }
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
