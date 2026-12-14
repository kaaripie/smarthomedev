import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDemoStore, ApiError } from '../api/demo.ts';
import { headStageDemoState } from '../demo/head-stage-api.ts';
import { initialRegistryState } from '../demo/initial-state.ts';
import { createChangeWorkMethods } from './methods.ts';
import {
  STATUS,
  TEXT,
  changeWorkAssemblyEntry,
  changeWorkBlocksAssembly,
  changeWorkView,
  replacementTargets,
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

async function assignA3(ctx, extra = {}) {
  return ctx.api.assignTemplateReplacement({
    ...eng,
    rowId: 'a3',
    targetId: 't2',
    reason: 'Покупатель выбрал двухкомнатную',
    expectedRevision: ctx.rev(),
    ...extra,
  });
}

test('цели замены: все опубликованные шаблоны объекта, кроме текущего (v8.12 changeConfigDialog)', () => {
  const s = initialRegistryState();
  s.templates.push({
    id: 't2b',
    obj: 'o1',
    family: 't2',
    name: 'Двухкомнатная',
    version: 2,
    published: true,
  });
  s.templates.push({
    id: 't3d',
    obj: 'o1',
    family: 't3',
    name: 'Черновик',
    version: 1,
    published: false,
  });
  const ids = replacementTargets(
    s,
    s.rows.find((r) => r.id === 'a3'),
  ).map((t) => t.id);
  assert.deepEqual(ids, ['t2b', 't2'], 'включая более старые версии и другие семейства');
});

test('UC-12 полный путь: назначение → старт → возврат в B2C → разукомплектование → шаг 1', async () => {
  const ctx = setup();
  assert.deepEqual(ctx.row().bound, { H1: 'demo-head-201' });
  const preview = await ctx.api.previewTemplateReplacement({
    ...eng,
    rowId: 'a3',
    targetId: 't2',
    reason: 'x',
    expectedRevision: ctx.rev(),
  });
  assert.equal(preview.note, TEXT.begunNote);
  assert.equal(preview.submit, TEXT.submitBegun);
  assert.equal(preview.changesConfiguration, false);
  assert.deepEqual(
    preview.targets.map((t) => t.id),
    ['t2'],
  );
  assert.ok(preview.diff.length > 0, 'отчёт configDiff по выбранной цели');
  assert.ok(preview.diff.every((d) => d.label && d.type && 'categories' in d));
  assert.equal(ctx.row().tpl, 't1', 'предпросмотр ничего не меняет');

  await assignA3(ctx);
  let r = ctx.row();
  assert.equal(r.changeWork.kind, 'replace');
  assert.equal(r.changeWork.status, STATUS.assigned);
  assert.equal(r.workCase.kind, 'assembly');
  assert.equal(r.tpl, 't1', 'до начала работ конфигурация не меняется');
  assert.equal(changeWorkBlocksAssembly(r), true);

  await reject(
    ctx.api.startChangeWork({
      role: 'tech',
      actorId: 'w2',
      rowId: 'a3',
      expectedRevision: ctx.rev(),
    }),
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
  await reject(
    ctx.api.cancelChangeWork({ ...eng, rowId: 'a3', expectedRevision: ctx.rev() }),
    'BLOCKED',
    /восстановление/,
  );
  await reject(
    ctx.api.finishDisassembly({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() }),
    'BLOCKED',
    /возврат всех/,
  );

  const view = changeWorkView(ctx.store.read(), r, tech);
  assert.deepEqual(
    view.work.returns.map((x) => [x.code, x.sn, x.available]),
    [['H1', 'DEMO-SN-201', true]],
  );
  assert.equal(view.work.finishDisassembly.visible, false);

  await reject(
    ctx.api.confirmChangeReturn({ ...tech, rowId: 'a3', code: 'H1', expectedRevision: ctx.rev() }),
    'VALIDATION',
  );
  await ctx.api.confirmChangeReturn({
    ...tech,
    rowId: 'a3',
    code: 'H1',
    confirmed: true,
    expectedRevision: ctx.rev(),
  });
  r = ctx.row();
  assert.deepEqual(r.bound, {});
  assert.equal(r.changeWork.returned.H1.sn, 'DEMO-SN-201');
  assert.equal(r.changeWork.returned.H1.demo, true);
  assert.equal(ctx.store.read().b2cReturns.length, 1);
  await reject(
    ctx.api.confirmChangeReturn({
      ...tech,
      rowId: 'a3',
      code: 'H1',
      confirmed: true,
      expectedRevision: ctx.rev(),
    }),
    'BLOCKED',
  );

  const oldJournal = structuredClone(r.finishJournal || []);
  await ctx.api.finishDisassembly({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() });
  r = ctx.row();
  assert.deepEqual(r.finishJournal.slice(0, oldJournal.length), oldJournal);
  assert.equal(
    r.finishJournal.some((e) => e.key === 'reset-prep'),
    false,
    'в старой строке подготовка не была засвидетельствована',
  );
  assert.ok(r.finishJournal.some((e) => e.key === 'reset-heads' && e.by === tech.actorId));
  assert.equal(r.tpl, 't2');
  assert.equal(r.version, 1);
  assert.equal(r.snapshot.id, 't2');
  assert.equal(r.changeWork.status, STATUS.applied);
  assert.deepEqual(r.changeWork.tasks, [TEXT.restartTask]);
  for (const f of [
    'phase',
    'assemblyStart',
    'headBindings',
    'headCheckResults',
    'headIdentityChecks',
    'bound',
  ])
    assert.equal(r[f], undefined, 'сброшено: ' + f);
  assert.ok(
    Array.isArray(r.headStageHistory) || r.headStageHistory === undefined,
    'история не стирается',
  );
  // IC6: шаг 1 — startAssembly (требует started=false); proto ставит started=true, view=0.
  assert.equal(r.started, false);
  assert.equal(changeWorkBlocksAssembly(r), false);
  assert.equal(changeWorkAssemblyEntry(r), 'preparation');

  await ctx.api.setChangeTask({
    ...tech,
    rowId: 'a3',
    index: 0,
    done: true,
    expectedRevision: ctx.rev(),
  });
  const finalView = changeWorkView(ctx.store.read(), ctx.row(), tech);
  assert.equal(finalView.work.tasks[0].done, true);
  assert.equal(finalView.work.finishTechnical.available, false);
  assert.equal(
    finalView.work.finishTechnical.reason,
    TEXT.checksOpen,
    'без finishGate — fail closed',
  );
  await reject(
    ctx.api.finishChangeWork({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() }),
    'BLOCKED',
    /проверки/,
  );
  assert.deepEqual(
    ctx.row().changeWorkHistory.map((h) => h.action),
    ['assign-replace', 'start', 'return-b2c', 'finish-disassembly', 'task-done'],
  );
});

test('дочерние приборы возвращаются раньше головного', async () => {
  const ctx = setup((s) => {
    const r = s.rows.find((x) => x.id === 'a3');
    r.bound.S1 = 'demo-switch-1';
    return s;
  });
  await assignA3(ctx);
  await ctx.api.startChangeWork({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() });
  const v = changeWorkView(ctx.store.read(), ctx.row(), tech);
  assert.deepEqual(
    v.work.returns.map((x) => [x.code, x.available, x.reason]),
    [
      ['S1', true, ''],
      ['H1', false, TEXT.childrenFirst],
    ],
  );
  await reject(
    ctx.api.confirmChangeReturn({
      ...tech,
      rowId: 'a3',
      code: 'H1',
      confirmed: true,
      expectedRevision: ctx.rev(),
    }),
    'BLOCKED',
    /дочерние/,
  );
  await ctx.api.confirmChangeReturn({
    ...tech,
    rowId: 'a3',
    code: 'S1',
    confirmed: true,
    expectedRevision: ctx.rev(),
  });
  await ctx.api.confirmChangeReturn({
    ...tech,
    rowId: 'a3',
    code: 'H1',
    confirmed: true,
    expectedRevision: ctx.rev(),
  });
  assert.deepEqual(ctx.row().bound, {});
});

test('назначение: права, обоснование, житель, активная работа, отгруженный без модуля заявок', async () => {
  // a10 – прежняя доработка K6 без эпизода ручного возврата.
  const ctx = setup((s) => {
    const a10 = s.rows.find((x) => x.id === 'a10');
    delete a10.returnToWork;
    Object.assign(a10, {
      kitStatus: 'K6',
      rework: true,
      started: false,
      paused: false,
      sealed: false,
    });
    return s;
  });
  await reject(assignA3(ctx, { role: 'tech', actorId: 'w1' }), 'FORBIDDEN', /инженера/);
  await reject(assignA3(ctx, { reason: '   ' }), 'VALIDATION', /обоснование/);
  await reject(assignA3(ctx, { targetId: 't1' }), 'VALIDATION');
  await reject(assignA3(ctx, { rowId: 'a7' }), 'BLOCKED', /жителем/);
  await reject(assignA3(ctx, { rowId: 'a9', targetId: 't2' }), 'BLOCKED', /завершите сервис/);
  await reject(
    assignA3(ctx, { rowId: 'a10', targetId: 't1' }),
    'UNSUPPORTED',
    /существующий сервис/,
  );
  await assignA3(ctx);
  await reject(assignA3(ctx), 'BLOCKED', /текущую работу/);
});

test('неначатая квартира: конфигурация назначается сразу, без работы', async () => {
  const ctx = setup();
  const r = await assignA3(ctx, { rowId: 'a2' });
  assert.equal(r.workId, null);
  const a2 = ctx.row('a2');
  assert.equal(a2.tpl, 't2');
  assert.equal(a2.changeWork, undefined);
  assert.equal(a2.started, false);
});

test('упакованный (не отгруженный): автоматический возврат в работу при назначении (startAutoReturn)', async () => {
  const ctx = setup((s) => {
    s.rows.find((x) => x.id === 'a3').paused = true;
    return s;
  });
  await assignA3(ctx, { rowId: 'a5', targetId: 't1' });
  let r = ctx.row('a5');
  assert.equal(r.workCase.kind, 'rework');
  assert.equal(r.rework, true);
  assert.equal(r.changeWork.wasSealed, false);
  assert.equal(r.changeWork.autoReturn, true);
  assert.equal(r.sealed, false);
  assert.equal(r.paused, true);
  assert.equal(r.returnToWork.status, 'Активен');
  assert.equal(r.returnToWork.auto, true);
  assert.equal(r.returnToWork.workId, r.changeWork.id);
  await ctx.api.startChangeWork({ ...tech, rowId: 'a5', expectedRevision: ctx.rev() });
  r = ctx.row('a5');
  const v = changeWorkView(ctx.store.read(), r, tech);
  assert.equal(v.work.finishDisassembly.visible, true, 'без привязок — сразу завершение');
  assert.equal(v.work.newBox, null, 'новая коробка — только для вскрытого при старте');
  await ctx.api.finishDisassembly({ ...tech, rowId: 'a5', expectedRevision: ctx.rev() });
  await reject(
    ctx.api.setChangeTask({ ...tech, rowId: 'a5', newBox: true, expectedRevision: ctx.rev() }),
    'VALIDATION',
  );
});

test('одна активная квартира: старт блокируется, если у наладчика идёт другая', async () => {
  const ctx = setup((s) => {
    const r = s.rows.find((x) => x.id === 'a2');
    r.started = true;
    return s;
  });
  await assignA3(ctx);
  await reject(
    ctx.api.startChangeWork({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() }),
    'BLOCKED',
    /приостановите квартиру 102/,
  );
});

test('отмена до начала: только инженер; workCase снят, решение по версии снова возможно', async () => {
  const ctx = setup();
  await assignA3(ctx);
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

test('доработка по версии (update): выборочное применение сохраняет незатронутые привязки', async () => {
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
  const ctx = setup();
  await assignA3(ctx);
  const after = () => JSON.stringify(ctx.store.read());
  let snap = after();
  await reject(assignA3(ctx), 'BLOCKED', /текущую работу/);
  assert.equal(after(), snap);
  await ctx.api.startChangeWork({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() });
  snap = after();
  await reject(
    ctx.api.startChangeWork({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() }),
    'BLOCKED',
  );
  await reject(
    ctx.api.finishDisassembly({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() }),
    'BLOCKED',
  );
  assert.equal(after(), snap, 'старт/разукомплектование повторно — без изменений');
  await ctx.api.confirmChangeReturn({
    ...tech,
    rowId: 'a3',
    code: 'H1',
    confirmed: true,
    expectedRevision: ctx.rev(),
  });
  const returned = ctx.row().changeWork.returned;
  snap = after();
  await reject(
    ctx.api.confirmChangeReturn({
      ...tech,
      rowId: 'a3',
      code: 'H1',
      confirmed: true,
      expectedRevision: ctx.rev(),
    }),
    'BLOCKED',
  );
  assert.equal(after(), snap);
  await ctx.api.finishDisassembly({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() });
  const snapshot = structuredClone(ctx.row().snapshot);
  snap = after();
  await reject(
    ctx.api.finishDisassembly({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() }),
    'BLOCKED',
  );
  await reject(
    ctx.api.finishDisassembly({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() - 1 }),
    'CONFLICT',
  );
  await reject(
    ctx.api.finishChangeWork({ ...tech, rowId: 'a3', expectedRevision: ctx.rev() }),
    'BLOCKED',
  );
  await reject(assignA3(ctx), 'BLOCKED');
  assert.equal(after(), snap);
  assert.deepEqual(ctx.row().snapshot, snapshot);
  assert.deepEqual(ctx.row().changeWork.returned, returned);
});

test('отгруженный: связанная сервисная заявка; старт ждёт подтверждения, отмена отзывает', async () => {
  const ctx = setup();
  await assignA3(ctx, { rowId: 'a6' });
  const r = ctx.row('a6');
  assert.equal(r.workCase.kind, 'service');
  assert.equal(r.workCase.status, 'На подтверждении');
  const request = ctx.store.read().services.find((x) => x.workId === r.changeWork.id);
  assert.ok(request, 'заявка связана с работой');
  await reject(
    ctx.api.startChangeWork({
      role: 'tech',
      actorId: 'w2',
      rowId: 'a6',
      expectedRevision: ctx.rev(),
    }),
    'BLOCKED',
    /второй стороной/,
  );
  await ctx.api.cancelChangeWork({ ...eng, rowId: 'a6', expectedRevision: ctx.rev() });
  const after = ctx.store.read().services.find((x) => x.id === request.id);
  assert.equal(after.status, 'Отозвана');
  assert.equal(ctx.row('a6').changeWork.status, STATUS.canceled);
});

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
