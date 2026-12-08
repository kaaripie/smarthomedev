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
