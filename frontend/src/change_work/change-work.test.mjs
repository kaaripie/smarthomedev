import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDemoStore, ApiError } from '../api/demo.ts';
import { headStageDemoState } from '../demo/head-stage-api.ts';
import { decideVersion } from '../template-versions.ts';
import { createChangeWorkMethods } from './methods.ts';
import { ChangeWorkError, createWork } from './engine.ts';
import {
  STATUS,
  TEXT,
  changeWorkAssemblyEntry,
  changeWorkBlocksAssembly,
  changeWorkView,
  startBlocker,
} from './rules.ts';

const KEY = 'smarthome-sdds-registry-v1';
function setup(mutate = (s) => s, options = {}) {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const state = mutate(headStageDemoState(5));
  storage.setItem(KEY, JSON.stringify(state));
  const store = createDemoStore(storage);
  const api = createChangeWorkMethods({
    ...store,
    ApiError,
    now: () => '2026-12-08T18:00:00Z',
    ...options,
  });
  const row = (id = 'a3') => store.read().rows.find((r) => r.id === id);
  const rev = () => store.read().revision;
  return { api, store, row, rev };
}
const eng = { role: 'engineer', actorId: 'engineer' };
const tech = { role: 'tech', actorId: 'w1' };
const reject = (p, code, re) =>
  assert.rejects(p, (e) => e.code === code && (!re || re.test(e.message)), `${code} ${re}`);

/**
 * Новая версия семейства t1: головное H1 заменено на H2, S1 переподключается к H2. Затронутые
 * привязки (S1 и H1) отключаются выборочно; разукомплектования нет (Р-122).
 */
function publishV3(s) {
  const t = structuredClone(s.templates.find((x) => x.id === 't1'));
  t.id = 't1-v3';
  t.version = 3;
  t.reason = 'Головное устройство переносится';
  t.positions = t.positions.map((p) =>
    p.code === 'H1' ? { ...p, code: 'H2' } : p.code === 'S1' ? { ...p, parent: 'H2' } : p,
  );
  s.templates.push(t);
  return s;
}
/** Решение инженера «Обновить» (choice apply) по квартире: создаёт работу kind 'update'. */
const update = (s, rowId = 'a3') =>
  decideVersion(publishV3(s), { role: 'engineer', actorId: 'engineer', rowId, choice: 'apply' });
const seeded = (mutate = (s) => s) => setup((s) => update(mutate(s)));
const withS1 = (s) => {
  s.rows.find((x) => x.id === 'a3').bound.S1 = 'demo-switch-1';
  return s;
};
const confirm = (ctx, code, extra = {}) =>
  ctx.api.confirmChangeReturn({
    ...tech,
    rowId: 'a3',
    code,
    confirmed: true,
    expectedRevision: ctx.rev(),
    ...extra,
  });

test('API ЛК: разукомплектования и замены шаблона нет – ни команд, ни текстов', () => {
  const api = setup().api;
  for (const name of [
    'finishDisassembly',
    'previewTemplateReplacement',
    'assignTemplateReplacement',
  ])
    assert.equal(name in api, false, name);
  for (const key of ['dialogTitle', 'openButton', 'panelTitle', 'finishDisassembly', 'begunNote'])
    assert.equal(key in TEXT, false, key);
  assert.equal(/разукомплект/i.test(JSON.stringify(TEXT)), false);
});

test('UC-12 полный путь «Обновить»: назначение → старт → выборочное отключение → применение', async () => {
  const ctx = seeded(withS1);
  let r = ctx.row();
  assert.equal(r.changeWork.kind, 'update');
  assert.equal(r.changeWork.status, STATUS.assigned);
  assert.equal(r.workCase.kind, 'assembly');
  assert.equal(r.tpl, 't1', 'до начала работ конфигурация не меняется');
  assert.equal(changeWorkBlocksAssembly(r), true);
  const assigned = changeWorkView(ctx.store.read(), r, tech);
  assert.equal(assigned.work.title, TEXT.updateTitle);
  assert.equal('assign' in assigned, false, 'в карточке нет назначения замены шаблона');
  assert.equal('finishDisassembly' in assigned.work, false);

  await reject(
    ctx.api.startChangeWork({ role: 'tech', actorId: 'w2', rowId: 'a3', expectedRevision: ctx.rev() }),
    'BLOCKED',
    /исполнителя/,
  );
  await reject(
    ctx.api.startChangeWork({ ...eng, rowId: 'a3', expectedRevision: ctx.rev() }),
    'FORBIDDEN',
    /наладчику/,
  );
  await reject(
    ctx.api.startChangeWork({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() - 1 }),
    'CONFLICT',
  );
  await ctx.api.startChangeWork({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() });
  r = ctx.row();
  assert.equal(r.changeWork.status, STATUS.started);
  assert.equal(r.workCase.status, 'В работе');
  assert.deepEqual([...r.changeWork.pendingDetach].sort(), ['H1', 'S1']);
  await reject(
    ctx.api.cancelChangeWork({ ...eng, rowId: 'a3', expectedRevision: ctx.rev() }),
    'BLOCKED',
    /восстановление/,
  );

  const view = changeWorkView(ctx.store.read(), r, tech);
  assert.deepEqual(
    view.work.returns.map((x) => [x.code, x.available, x.reason]),
    [
      ['S1', true, ''],
      ['H1', false, TEXT.childrenFirst],
    ],
  );
  await reject(confirm(ctx, 'H1'), 'BLOCKED', /дочерние/);
  await reject(confirm(ctx, 'S1', { confirmed: undefined }), 'VALIDATION');
  await confirm(ctx, 'S1');
  assert.equal(ctx.row().changeWork.status, STATUS.started, 'H1 ещё привязан');
  await confirm(ctx, 'H1');
  r = ctx.row();
  assert.equal(r.changeWork.returned.H1.sn, 'DEMO-SN-201');
  assert.equal(r.changeWork.returned.H1.demo, true);
  assert.equal(ctx.store.read().b2cReturns.length, 2);
  await reject(confirm(ctx, 'H1'), 'BLOCKED');

  assert.equal(r.changeWork.status, STATUS.applied);
  assert.equal(r.tpl, 't1-v3');
  assert.equal(r.version, 3);
  assert.ok(r.changeWork.tasks.some((t) => t.startsWith(TEXT.detachTask)));
  assert.equal(changeWorkBlocksAssembly(r), false);
  assert.ok(changeWorkAssemblyEntry(r), 'после применения – шаги мастера по новой конфигурации');

  for (let index = 0; index < r.changeWork.tasks.length; index++)
    await ctx.api.setChangeTask({ ...tech, rowId: 'a3', index, done: true, expectedRevision: ctx.rev() });
  const finalView = changeWorkView(ctx.store.read(), ctx.row(), tech);
  assert.ok(finalView.work.tasks.every((t) => t.done));
  assert.equal(finalView.work.finishTechnical.reason, TEXT.checksOpen, 'без finishGate – fail closed');
  await reject(
    ctx.api.finishChangeWork({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() }),
    'BLOCKED',
    /проверки/,
  );
  assert.deepEqual(
    [...new Set(ctx.row().changeWorkHistory.map((h) => h.action))],
    ['start', 'return-b2c', 'task-done'],
  );
}); // prettier-ignore

test('собранный и отгруженный комплект: «Обновить» не создаёт работу без возврата в работу или сервиса', () => {
  const s = publishV3(headStageDemoState(5));
  for (const rowId of ['a5', 'a6']) {
    const before = JSON.stringify(s);
    // К5/К9 не в очереди решений (Р-31): К5 сначала возвращают в работу (Р-130), К9 – сервис.
    assert.throws(
      () => decideVersion(s, { role: 'engineer', actorId: 'engineer', rowId, choice: 'apply' }),
      /Нет актуального решения/,
    );
    const draft = structuredClone(s);
    const row = draft.rows.find((x) => x.id === rowId);
    assert.throws(
      () =>
        createWork(draft, row, {
          target: draft.templates.find((t) => t.id === 't1-v3'),
          diff: [],
          reason: 'x',
          actorId: 'engineer',
          at: 'T',
        }),
      (e) =>
        e instanceof ChangeWorkError &&
        (rowId === 'a5' ? /верните комплект в работу/ : /откройте сервис/).test(e.message),
    );
    assert.equal(JSON.stringify(s), before);
  }
});

test('одна активная квартира: старт блокируется, если у наладчика идёт другая', async () => {
  const ctx = seeded((s) => {
    const r = s.rows.find((x) => x.id === 'a2');
    r.started = true;
    return s;
  });
  await reject(
    ctx.api.startChangeWork({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() }),
    'BLOCKED',
    /приостановите квартиру 102/,
  );
});

test('отмена до начала: только инженер; workCase снят, решение по версии снова возможно', async () => {
  const ctx = seeded();
  await reject(
    ctx.api.cancelChangeWork({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() }),
    'FORBIDDEN',
  );
  await ctx.api.cancelChangeWork({ ...eng, rowId: 'a3', expectedRevision: ctx.rev() });
  const r = ctx.row();
  assert.equal(r.changeWork.status, STATUS.canceled);
  assert.equal(r.workCase, undefined);
  assert.equal(r.workCaseHistory[0].status, 'Отозвана');
  assert.equal(r.tpl, 't1');
  assert.equal(changeWorkBlocksAssembly(r), false);
});

test('обновление по версии (update): выборочное применение сохраняет незатронутые привязки', async () => {
  const ctx = setup((s) => {
    const r = s.rows.find((x) => x.id === 'a3');
    r.bound = { H1: 'demo-head-201', S1: 'dev-s1' };
    const target = structuredClone(r.snapshot || s.templates.find((t) => t.id === 't1'));
    target.version = 3;
    target.id = 't1-v3';
    target.positions = target.positions.filter((p) => p.code !== 'S1');
    r.changeWork = {
      id: 'tw9',
      kind: 'update',
      reason: 'Версия v3: S1 снят с проекта',
      status: STATUS.assigned,
      source: structuredClone(r.snapshot || s.templates.find((t) => t.id === 't1')),
      target,
      diff: [{ type: 'Физический состав', label: 'Удалить S1', codes: ['S1'] }],
      returned: {},
      checks: {},
    };
    s.workSequence = 9;
    return s;
  });
  await ctx.api.startChangeWork({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() });
  let r = ctx.row();
  assert.equal(r.changeWork.status, STATUS.started);
  assert.deepEqual(r.changeWork.pendingDetach, ['S1']);
  const headBefore = structuredClone(r.headBindings);
  const v = changeWorkView(ctx.store.read(), r, tech);
  assert.deepEqual(
    v.work.returns.map((x) => x.code),
    ['S1'],
  );
  await ctx.api.confirmChangeReturn({
    ...tech,
    rowId: 'a3',
    code: 'S1',
    confirmed: true,
    expectedRevision: ctx.rev(),
  });
  r = ctx.row();
  assert.equal(r.changeWork.status, STATUS.applied);
  assert.deepEqual(r.bound, { H1: 'demo-head-201' }, 'незатронутые сохранены');
  assert.deepEqual(r.headBindings, headBefore, 'физическая идентичность головного сохранена');
  assert.equal(r.tpl, 't1-v3');
  assert.equal(r.version, 3);
  assert.ok(r.changeWork.tasks.some((t) => t.startsWith(TEXT.detachTask)));
});

test('повторные команды не меняют состояние и не теряют снимок/привязки', async () => {
  const ctx = seeded();
  const after = () => JSON.stringify(ctx.store.read());
  await ctx.api.startChangeWork({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() });
  let snap = after();
  await reject(
    ctx.api.startChangeWork({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() }),
    'BLOCKED',
  );
  await reject(
    ctx.api.setChangeTask({ ...tech, rowId: 'a3', index: 0, done: true, expectedRevision: ctx.rev() }),
    'BLOCKED',
    /после применения/,
  );
  assert.equal(after(), snap, 'повторный старт и задания до применения – без изменений');
  await confirm(ctx, 'H1');
  const returned = ctx.row().changeWork.returned;
  const snapshot = structuredClone(ctx.row().snapshot);
  snap = after();
  await reject(confirm(ctx, 'H1'), 'BLOCKED');
  await reject(confirm(ctx, 'H1', { expectedRevision: ctx.rev() - 1 }), 'CONFLICT');
  await reject(
    ctx.api.finishChangeWork({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() }),
    'BLOCKED',
  );
  assert.equal(after(), snap);
  assert.deepEqual(ctx.row().snapshot, snapshot);
  assert.deepEqual(ctx.row().changeWork.returned, returned);
}); // prettier-ignore

test('работа по изменению без обоснования не начинается: WORK_REASON_REQUIRED, снимает администратор или РП', async () => {
  const ctx = setup((s) => {
    const r = s.rows.find((x) => x.id === 'a3');
    const source = structuredClone(r.snapshot || s.templates.find((t) => t.id === 't1'));
    r.changeWork = { id: 'tw9', kind: 'update', status: STATUS.assigned, reason: '  ', source, target: { ...source, id: 't1-v3', version: 3 }, diff: [], returned: {}, checks: {} };
    s.workSequence = 9;
    return s;
  });
  const blocker = startBlocker(ctx.store.read(), ctx.row(), 'tech', 'w1');
  assert.equal(blocker.code, 'WORK_REASON_REQUIRED');
  assert.deepEqual(blocker.resolver.roles, ['admin', 'rp']);
  const before = ctx.rev();
  await reject(ctx.api.startChangeWork({ ...tech, rowId: 'a3', expectedRevision: before }), 'BLOCKED', /Не указано основание работ/);
  assert.equal(ctx.rev(), before);
}); // prettier-ignore
