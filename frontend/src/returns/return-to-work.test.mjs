// Р-130 «Вернуть в работу»: К5 (собран, не отгружен) → К3 «В работе» на выбранном этапе.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshCabinetState } from '../demo/initial-state.ts';
import { createDemoApplicationApi } from '../demo/application-api.ts';
import { RETURN_STAGES, resetFromStage, returnable } from './return-to-work.ts';
import { returnViewMatches } from './contract.ts';

const KEY = 'smarthome-sdds-registry-v1';
function demo(patch) {
  const state = freshCabinetState();
  patch?.(state);
  const map = new Map([[KEY, JSON.stringify(state)]]);
  const api = createDemoApplicationApi({
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
  });
  const stored = () => JSON.parse(map.get(KEY));
  const row = (id = 'a10') => stored().rows.find((r) => r.id === id);
  return { api, stored, row };
}
const ret = async (api, patch = {}) => {
  const { revision } = await api.getRegistry();
  return api.returnToWork({
    objectId: 'o1',
    rowId: 'a10',
    expectedRevision: revision,
    reason: 'Замечание ОТК: перепроверить упаковку',
    workerId: 'w2',
    ...patch,
  });
};
const sealedPacking = (state) => {
  Object.assign(
    state.rows.find((r) => r.id === 'a10'),
    {
      packing: { done: { by: 'w2', at: '2026-11-18T10:00:00.000Z' }, seal: 'S-502', photo: 'p' },
    },
  );
};

test('инженер видит возврат у К5: прежний наладчик и этап «Упаковка» по умолчанию', async () => {
  const { api } = demo();
  const view = await api.getReturnToWork({ objectId: 'o1', rowId: 'a10' });
  assert.equal(view.canReturn, true);
  assert.equal(view.defaultWorker, 'w2');
  assert.equal(view.defaultStage, 'packing');
  assert.deepEqual(
    view.stages.map((s) => s.value),
    ['heads', 'devices', 'tests', 'packing'],
  );
  assert.equal(
    returnViewMatches(view, { objectId: 'o1', rowId: 'a10' }, { role: 'engineer' }),
    true,
  );
  const flat = await api.getApartmentWorkspace({ objectId: 'o1', rowId: 'a10' });
  assert.equal(flat.returnPanel, true);
});

test('возврат: пломба и фото аннулируются, К3 на «Упаковке», журнал – кто, когда, причина, этап', async () => {
  const { api, row } = demo(sealedPacking);
  const before = row();
  await ret(api);
  const after = row();
  assert.equal(after.kitStatus, 'K3');
  assert.notEqual(after.sealed, true);
  assert.notEqual(after.paused, true);
  assert.equal(after.phase, 'packing');
  assert.equal(after.packing, undefined);
  assert.equal(after.readySnapshot, undefined);
  // Этапы до упаковки, привязки и маркировка не сбрасываются.
  assert.deepEqual(after.deviceChecks, before.deviceChecks);
  assert.deepEqual(after.headBindings, before.headBindings);
  assert.deepEqual(after.deviceBindings, before.deviceBindings);
  assert.deepEqual(after.headMarkings, before.headMarkings);
  const entry = after.finishJournal.find((e) => e.key === 'return-to-work');
  // Р-59: сброс упаковки записан механизмом журнала шагов.
  assert.ok(after.finishJournal.some((e) => e.key === 'reset-packing'));
  assert.equal(entry.key, 'return-to-work');
  assert.equal(entry.reason, 'Замечание ОТК: перепроверить упаковку');
  assert.equal(entry.to, 'packing');
  assert.equal(entry.by, 'engineer');
  assert.ok(entry.at);
  assert.match(entry.text, /на этап «Упаковка»/);
});

test('этап «Устройства»: сбрасываются он и последующие, привязки и маркировка остаются', async () => {
  const { api, row } = demo(sealedPacking);
  const before = row();
  assert.ok(before.deviceChecks, 'сид: проверки устройств пройдены');
  await ret(api, { stage: 'devices' });
  const after = row();
  assert.equal(after.phase, 'devices');
  assert.equal(after.deviceChecks, undefined);
  assert.equal(after.finalChecks, undefined);
  assert.equal(after.packing, undefined);
  assert.deepEqual(after.headBindings, before.headBindings);
  assert.deepEqual(after.deviceBindings, before.deviceBindings);
  assert.deepEqual(after.headMarkings, before.headMarkings);
  assert.equal(after.deviceStageHistory.at(-1).to, 'devices');
  assert.equal(after.deviceStageHistory.at(-1).reason, 'return-to-work');
});

test('каскад этапов чистый: каждый этап сбрасывает себя и все последующие', () => {
  for (const { value } of RETURN_STAGES) {
    const row = {
      headCheckResults: {},
      headIdentityChecks: { H1: {} },
      deviceChecks: {},
      deviceFailures: {},
      finalChecks: {},
      packing: {},
      readySnapshot: {},
      headBindings: { H1: 'x' },
    };
    resetFromStage(row, value, { reason: 'return-to-work' });
    assert.equal(row.phase, value);
    assert.equal('headCheckResults' in row, value !== 'heads', value);
    // Возврат на «Головные устройства»: сверка заново, иначе этап не закрыть.
    assert.equal('headIdentityChecks' in row, value !== 'heads', value);
    assert.equal('deviceChecks' in row, ['tests', 'packing'].includes(value), value);
    assert.equal('finalChecks' in row, value === 'packing', value);
    assert.equal('packing' in row, false, value);
    assert.deepEqual(row.headBindings, { H1: 'x' });
  }
});

const w1Free = (state) => {
  Object.assign(
    state.rows.find((r) => r.id === 'a3'),
    { paused: true, kitStatus: 'K4' },
  );
};

test('смена наладчика пишется в историю назначений', async () => {
  const { api, row } = demo(w1Free);
  await ret(api, { workerId: 'w1' });
  const after = row();
  assert.equal(after.worker, 'w1');
  const last = after.assignmentHistory.at(-1);
  assert.equal(last.previousWorkerId, 'w2');
  assert.equal(last.workerId, 'w1');
  assert.equal(last.actorId, 'engineer');
});

test('права: РП и инженер интегратора; наладчик и застройщик (Администратор) – FORBIDDEN', async () => {
  for (const actorId of ['rp', 'engineer']) {
    const { api, row } = demo();
    await api.switchDemoAccount({ actorId });
    await ret(api);
    assert.equal(row().kitStatus, 'K3', actorId);
  }
  // Р-137: сторона застройщика (Администратор) – вне внутренних работ интегратора.
  {
    const { api, row } = demo();
    await api.switchDemoAccount({ actorId: 'admin' });
    await assert.rejects(api.getReturnToWork({ objectId: 'o1', rowId: 'a10' }), {
      code: 'FORBIDDEN',
    });
    await assert.rejects(ret(api), { code: 'FORBIDDEN' });
    assert.equal(row().kitStatus, 'K5');
  }
  for (const actorId of ['w1', 'w2']) {
    const { api, row } = demo();
    await api.switchDemoAccount({ actorId });
    const view = await api.getReturnToWork({ objectId: 'o1', rowId: 'a10' });
    assert.equal(view.canReturn, false, actorId);
    await assert.rejects(ret(api), { code: 'FORBIDDEN' }, actorId);
    assert.equal(row().kitStatus, 'K5', actorId);
  }
});

test('проверки API: причина, наладчик, этап, ревизия; не К5 – BLOCKED', async () => {
  const { api, row } = demo();
  await assert.rejects(ret(api, { reason: '   ' }), { code: 'VALIDATION' });
  await assert.rejects(ret(api, { workerId: 'nobody' }), { code: 'VALIDATION' });
  await assert.rejects(ret(api, { stage: 'design' }), { code: 'VALIDATION' });
  await assert.rejects(ret(api, { expectedRevision: -1 }), { code: 'CONFLICT' });
  assert.equal(row().kitStatus, 'K5');
  await ret(api);
  await assert.rejects(ret(api), { code: 'BLOCKED' }, 'повторный возврат К3');
  const shipped = demo();
  await assert.rejects(ret(shipped.api, { rowId: 'a4' }), { code: 'BLOCKED' }, '302 отгружен');
  assert.equal(returnable({ sealed: true, shipped: true }), false);
  assert.equal(returnable({ sealed: true, resident: true }), false);
  assert.equal(returnable({ sealed: true, deviceOperation: { status: 'running' } }), false);
  assert.equal(returnable({ sealed: false }), false);
});

test('Р-19: наладчик с другой активной сборкой – BLOCKED со ссылкой на квартиру', async () => {
  const { api, row } = demo(w1Free);
  await api.switchDemoAccount({ actorId: 'w2' });
  const { revision } = await api.getRegistry();
  await api.changeWorkSession({
    role: 'tech',
    actorId: 'w2',
    rowId: 'a8',
    action: 'resume',
    expectedRevision: revision,
  });
  await api.switchDemoAccount({ actorId: 'engineer' });
  await assert.rejects(ret(api), (error) => {
    assert.equal(error.code, 'BLOCKED');
    assert.match(error.message, /402/);
    return true;
  });
  assert.equal(row().kitStatus, 'K5');
  // Другой наладчик без активной сборки принимает комплект.
  await ret(api, { workerId: 'w1' });
  assert.equal(row().kitStatus, 'K3');
});

test('после возврата наладчик работает обычной сборкой: пауза и продолжение', async () => {
  const { api, row } = demo();
  await ret(api);
  await api.switchDemoAccount({ actorId: 'w2' });
  const flat = await api.getApartmentWorkspace({ objectId: 'o1', rowId: 'a10' });
  assert.equal(flat.returnPanel, false);
  assert.ok(flat.allowedActions.includes('pause'));
  const { revision } = await api.getRegistry();
  await api.changeWorkSession({
    role: 'tech',
    actorId: 'w2',
    rowId: 'a10',
    action: 'pause',
    expectedRevision: revision,
    pauseReason: 'Прочее',
  });
  assert.equal(row().kitStatus, 'K4');
});

test('возврат на «Головные устройства»: после повторной сверки этап закрывается, маркировка прежняя', async () => {
  const { api, row, stored } = demo(sealedPacking);
  const before = row();
  await ret(api, { stage: 'heads' });
  const back = row();
  assert.equal(back.phase, 'heads');
  assert.equal(back.headIdentityChecks, undefined);
  assert.deepEqual(back.headMarkings, before.headMarkings);
  await api.switchDemoAccount({ actorId: 'w2' });
  const { headIdentityState } = await import('../api/work-session.ts');
  const heads = Object.keys(before.headMarkings || {});
  assert.ok(heads.length > 0, 'сид: головные промаркированы');
  for (const code of heads) {
    const state = stored();
    const current = state.rows.find((r) => r.id === 'a10');
    await api.confirmHeadIdentity({
      objectId: 'o1',
      rowId: 'a10',
      code,
      expectedRevision: state.revision,
      expectedBinding: headIdentityState(state, current, 'w2', code).token,
      confirmed: true,
    });
  }
  assert.equal(row().phase, 'devices');
  assert.deepEqual(row().headMarkings, before.headMarkings);
});
