// «Заменить устройство» у любой привязанной позиции квартиры в работе: каскад сброса для
// исполнительного и головного устройства, структурные причины недоступности; у собранного
// комплекта замена – только после «Вернуть в работу» (Р-130).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoStore } from './demo.ts';
import { createDemoApplicationApi } from '../demo/application-api.ts';
import { workspaceMatches } from './assembly-workspace-contract.ts';
import { resumeBlockerText } from './session-blockers.ts';
import { kitBadges } from '../registry-view.ts';

function setup() {
  const map = new Map();
  const storage = { getItem: (k) => map.get(k) || null, setItem: (k, v) => map.set(k, v) };
  const api = createDemoApplicationApi(storage);
  const store = createDemoStore(storage);
  const row = (id) => store.read().rows.find((r) => r.id === id);
  const patch = (id, fn) => {
    const state = store.read();
    fn(state.rows.find((r) => r.id === id));
    store.save(state);
  };
  const revision = async () => (await api.getRegistry()).revision;
  const enter = (actorId) => api.switchDemoAccount({ actorId });
  const workspace = async (rowId) => {
    const req = { objectId: 'o1', rowId };
    const dto = await api.getApartmentWorkspace(req);
    const { session } = await api.getRegistry();
    assert.equal(workspaceMatches(dto, req, session), true);
    return dto;
  };
  const position = async (rowId, code) =>
    (await workspace(rowId)).positions.find((p) => p.code === code);
  const resume = async (rowId, actorId = 'w2') =>
    api.changeWorkSession({
      role: 'tech',
      actorId,
      rowId,
      action: 'resume',
      expectedRevision: await revision(),
    });
  const reject = async (rowId, code, actorId = 'w2') =>
    api.rejectPairedDevice({
      role: 'tech',
      actorId,
      rowId,
      code,
      expectedRevision: await revision(),
    });
  const returnHead = async (rowId, code, actorId = 'w2') =>
    api.returnHeadDevice({
      role: 'tech',
      actorId,
      rowId,
      code,
      expectedRevision: await revision(),
    });
  return {
    api,
    store,
    row,
    patch,
    enter,
    workspace,
    position,
    resume,
    reject,
    returnHead,
    revision,
  };
}

const checksOf = (row, code) =>
  Object.keys(row.deviceChecks || {}).filter((key) => key.split('~')[0] === code);

test('замена: на паузе кнопка неактивна с WORK_PAUSED, у чужой квартиры – NOT_ASSIGNEE', async () => {
  const t = setup();
  await t.enter('w2');
  const paused = await t.position('a8', 'S2');
  assert.equal(paused.replace.blocker.code, 'WORK_PAUSED');
  assert.equal(paused.allowedActions.includes('rejectPairedDevice'), false);
  await t.enter('rp');
  const foreign = await t.position('a8', 'S2');
  assert.equal(foreign.replace.blocker.code, 'NOT_ASSIGNEE');
  await t.enter('w2');
  await t.resume('a8');
  const live = await t.position('a8', 'S2');
  assert.equal(live.replace.blocker, null);
  assert.ok(live.allowedActions.includes('rejectPairedDevice'));
  // Р-132: головное с привязанными подчинёнными не заменяется – причина и закрытая кнопка.
  const head = await t.position('a8', 'H2');
  const expected = t
    .row('a8')
    .snapshot.positions.filter((p) => p.parent === 'H2' && t.row('a8').bound[p.code])
    .map((p) => p.code);
  assert.ok(expected.length > 1);
  assert.deepEqual(head.replace.dependents, expected);
  assert.equal(head.replace.blocker.code, 'HEAD_HAS_DEPENDENTS');
  assert.equal(head.replace.blocker.message, 'Сначала отвяжите подчинённые устройства');
  assert.equal(head.allowedActions.includes('returnHeadDevice'), false);
});

test('замена: отгруженная без сервиса и у жителя – структурная причина', async () => {
  const t = setup();
  await t.enter('w2');
  const shipped = (await t.workspace('a6')).positions;
  assert.ok(shipped.every((p) => p.replace === null || p.replace.blocker));
  const resident = await t.workspace('a7');
  assert.ok(resident.positions.every((p) => p.replace === null));
});

test('каскад исполнительного: позиция к поиску, итоговые шаги сброшены, остальные проверки целы', async () => {
  const t = setup();
  await t.enter('w2');
  await t.resume('a8');
  // Сборка дошла до «Проверки комплекта»: замена возвращает мастер на «Устройства».
  t.patch('a8', (row) => {
    row.phase = 'tests';
    row.finalChecks = { count: { status: 'passed' } };
    row.packing = { box: true };
  });
  const before = t.row('a8');
  const other = checksOf(before, 'Ws1');
  assert.ok(checksOf(before, 'S2').length > 0);
  assert.ok(other.length > 0);
  await t.reject('a8', 'S2');
  const after = t.row('a8');
  assert.equal(after.bound.S2, undefined);
  assert.equal(after.deviceBindings.S2, undefined);
  assert.deepEqual(checksOf(after, 'S2'), []);
  assert.deepEqual(checksOf(after, 'Ws1'), other);
  assert.equal(after.phase, 'devices');
  assert.equal(after.finalChecks, undefined);
  assert.equal(after.packing, undefined);
  assert.deepEqual(
    { to: after.deviceStageHistory.at(-1).to, reason: after.deviceStageHistory.at(-1).reason },
    { to: 'devices', reason: 'assembly-replace' },
  );
  assert.equal(after.bound.H2, before.bound.H2);
});

test('Р-132 головное: замена закрыта в API, пока привязаны подчинённые; после отвязки – только головное', async () => {
  const t = setup();
  await t.enter('w2');
  await t.resume('a8');
  const before = t.row('a8');
  const dependents = before.snapshot.positions
    .filter((p) => p.parent === 'H2' && before.bound[p.code])
    .map((p) => p.code);
  const stored = t.store.read().revision;
  await assert.rejects(t.returnHead('a8', 'H2'), {
    code: 'BLOCKED',
    message: 'Сначала отвяжите подчинённые устройства',
  });
  assert.equal(t.store.read().revision, stored, 'отказ без записи');
  assert.equal(t.row('a8').bound.H2, before.bound.H2);
  // Автопереноса нет: подчинённые отвязывает наладчик «Заменить устройство».
  for (const code of dependents) await t.reject('a8', code);
  const head = await t.position('a8', 'H2');
  assert.deepEqual(head.replace.dependents, []);
  assert.equal(head.replace.blocker, null);
  assert.ok(head.allowedActions.includes('returnHeadDevice'));
  await t.returnHead('a8', 'H2');
  const after = t.row('a8');
  assert.equal(after.bound.H2, undefined);
  // Чужие ветки не трогаются.
  assert.equal(after.bound.H1, before.bound.H1);
  assert.equal(after.bound.S1, before.bound.S1);
  assert.equal(after.phase, 'heads');
  assert.equal(after.finalChecks, undefined);
  assert.equal(after.packing, undefined);
  assert.deepEqual(
    { to: after.headStageHistory.at(-1).to, reason: after.headStageHistory.at(-1).reason },
    { to: 'heads', reason: 'assembly-replace' },
  );
});

test('собранный 502 (К5): замена недоступна до «Вернуть в работу»; после возврата – обычная замена сборки', async () => {
  const t = setup();
  await t.enter('w2');
  const sealed = await t.position('a10', 'S2');
  // Карточка К5 – последнее готовое состояние: кнопки замены нет.
  assert.equal(sealed.replace, null);
  const registry = async () => (await t.api.getRegistry()).rows.find((r) => r.id === 'a10');
  assert.deepEqual(kitBadges(await registry()).map((b) => b.text), ['Собран']);
  await t.enter('engineer');
  await t.api.returnToWork({
    objectId: 'o1',
    rowId: 'a10',
    expectedRevision: await t.revision(),
    reason: 'Заменить выключатель S2 в детской: брак клавиши',
    workerId: 'w2',
  });
  await t.enter('w2');
  assert.deepEqual(kitBadges(await registry()).map((b) => b.text), ['В работе']);
  const live = await t.position('a10', 'S2');
  assert.equal(live.replace.blocker, null);
  await t.reject('a10', 'S2');
  const row = t.row('a10');
  assert.equal(row.bound.S2, undefined);
  assert.equal(row.phase, 'devices');
  assert.equal(row.deviceStageHistory.at(-1).reason, 'assembly-replace');
}); // prettier-ignore

test('продолжение приостановленного комплекта – «Продолжить нельзя»', () => {
  const blocker = { message: 'Работа приостановлена', resolver: { label: 'наладчик' } };
  assert.equal(
    resumeBlockerText(blocker),
    'Продолжить нельзя: работа приостановлена. Снимает: наладчик.',
  );
  assert.equal(
    resumeBlockerText(blocker, 'start'),
    'Начать нельзя: работа приостановлена. Снимает: наладчик.',
  );
});
