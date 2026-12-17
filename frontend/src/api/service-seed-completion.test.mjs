// Р-131: сервис учебных К9 демо (303 – a12, 302 – a6) без записи упаковки завершается по снимку
// готовности: пломба та же, повторной упаковки нет. Харнесс – как service-device-replace.
import { unpackStoredKitState } from './kit-lifecycle.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplicationApi } from './application.ts';
import { registryForWorkspace } from '../cabinet-route.ts';
import { devicePairingView, finishFlowAdapter } from './device-pairing.ts';
import { assemblyFinishView, finishFlowAdapterFrom } from '../assembly_finish/projection.ts';

const KEY = 'smarthome-sdds-registry-v1';
let ID = 'a12';
const flow = finishFlowAdapterFrom(finishFlowAdapter);

import { freshCabinetState } from '../demo/initial-state.ts';
async function harness(initial = freshCabinetState()) {
  const data = new Map([[KEY, JSON.stringify(initial)]]);
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  const api = await createApplicationApi({ mode: 'demo', storage });
  const h = { api, data, bound: null, actor: null };
  h.state = () => unpackStoredKitState(JSON.parse(data.get(KEY)));
  h.row = () => h.state().rows.find((r) => r.id === ID);
  h.enter = async (actorId) => {
    await api.switchDemoAccount({ actorId });
    h.bound = registryForWorkspace(api, await api.getWorkspace({ objectId: 'o1' }));
    h.actor = actorId;
  };
  h.registry = () => h.bound.getRegistry();
  h.call = async (name, input = {}) =>
    h.bound[name]({ rowId: ID, ...input, expectedRevision: (await h.registry()).revision });
  h.pairing = async () => {
    const r = await h.registry();
    return devicePairingView(
      r,
      r.rows.find((x) => x.id === ID),
      h.actor,
    );
  };
  h.finish = async () => {
    const r = await h.registry();
    const v = assemblyFinishView(
      r,
      r.rows.find((x) => x.id === ID),
      h.actor,
      flow,
      {
        scenarioRun: 'emulated',
      },
    );
    return { r, v };
  };
  h.svc = (name, input = {}) => api[name]({ objectId: 'o1', ...input });
  return h;
}

async function passFinalChecks(h) {
  const confirm = async (key, extra = {}, method = 'setFinalCheck') => {
    const { r, v } = await h.finish();
    await h.bound[method]({
      rowId: ID,
      expectedRevision: r.revision,
      contextToken: v.contextToken,
      key,
      ...extra,
    });
  };
  const { v } = await h.finish();
  assert.equal(v.tests.active, true, v.reason);
  for (const { key } of v.tests.rows) {
    if (key === 'final_count')
      await confirm(key, { value: v.tests.counts.physicalPlanned }, 'setFinalCount');
    else if (key.startsWith('final_online_')) await confirm(key, {}, 'runFinalScenario');
    await confirm(key, { value: true });
  }
}

for (const [id, number] of [
  ['a12', '303'],
  ['a6', '302'],
])
  test(`Р-131: сервис учебного К9 ${number} без записи упаковки – завершение по снимку готовности, пломба та же`, async () => {
    ID = id;
    const h = await harness();
    const shipped = h.row();
    assert.equal(shipped.kitStatus, 'K9');
    assert.equal(shipped.packing, undefined);
    await h.enter('engineer');
    const done = await h.call('returnToWork', { reason: 'Датчик', workerId: 'w2', stage: 'tests' });
    assert.equal(done.mode, 'service');
    await h.enter('w2');
    const open = (await h.svc('getApartmentService', { apartmentId: ID })).open;
    assert.equal(open.blockers.complete?.reason, 'STEPS_NOT_CONFIRMED');
    await passFinalChecks(h);
    const ready = (await h.svc('getApartmentService', { apartmentId: ID })).open;
    assert.equal(ready.blockers.complete, undefined);
    await h.svc('completeServiceWork', { requestId: open.id, completion: 'Проверки пройдены' });
    const row = h.row();
    assert.deepEqual([row.kitStatus, row.sealed, row.shipped], ['K9', true, true]);
    assert.deepEqual(row.readySnapshot, shipped.readySnapshot);
    assert.equal(row.packing, undefined);
  });
