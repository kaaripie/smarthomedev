import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoStore } from '../api/demo.ts';
import { createDemoApplicationApi } from '../demo/application-api.ts';
import { createHttpApplicationApi } from '../api/http-application.ts';
import { captureReadyRecord, workspacePositions } from './ready-record.ts';

const request = { objectId: 'o1', rowId: 'a7' };
test('карточка и готовый снимок берут S/N и MAC только у текущего подтверждённого экземпляра', () => {
  const template = { positions: [{ code: 'H1', type: 'head-demo' }, { code: 'S1' }] };
  const row = {
    snapshot: template,
    bound: { H1: 'one', S1: 'other' },
    headBindings: {
      H1: {
        status: 'confirmed',
        deviceId: 'one',
        sn: 'SYNTH-ONE',
        mac: '02:00:00:00:00:01',
        token: 'not-public',
      },
    },
    deviceBindings: { S1: { deviceId: 'old', sn: 'SYNTH-OLD' } },
  };
  const saved = captureReadyRecord({ row });
  assert.deepEqual(
    saved.positions.map(({ sn, mac }) => [sn, mac]),
    [
      ['SYNTH-ONE', '02:00:00:00:00:01'],
      ['', ''],
    ],
  );
  row.headBindings.H1.status = 'pending';
  assert.equal(workspacePositions(row, template)[0].sn, '');
  assert.equal(saved.positions[0].sn, 'SYNTH-ONE');
  assert.equal(JSON.stringify(saved).includes('not-public'), false);
});
function setup() {
  const map = new Map(),
    storage = { getItem: (k) => map.get(k) || null, setItem: (k, v) => map.set(k, v) };
  return { api: createDemoApplicationApi(storage), store: createDemoStore(storage), map };
}
test('capture clones facts at sealing without copying invitation, pairing or photo secrets', () => {
  const pos = { code: 'H1', name: 'Исходное имя', type: 'head-demo' };
  const doc = { title: 'Исходный документ' };
  const row = {
    id: 'row',
    obj: 'object',
    snapshot: { name: 'Исходный шаблон', positions: [pos] },
    residentAccount: 'secret',
    residentInvite: { navToken: 'secret' },
    packing: { photos: { ref: 'secret' } },
  };
  const saved = captureReadyRecord({ row, at: '2026-01-01', document: doc });
  doc.title = pos.name = 'Изменено';
  assert.equal(saved.positions[0].name, 'Исходное имя');
  assert.equal(saved.document.title, 'Исходный документ');
  assert.ok(!JSON.stringify(saved).includes('secret'));
});
test('read-only archive survives template and membership edits; removal of reader revokes read', async () => {
  const { api, store, map } = setup();
  const before = await api.getApartmentArchive(request);
  // Р-05: снимок a7 записан при упаковке полной карточки – все позиции шаблона.
  assert.equal(before.ready.positions.length, 5);
  assert.ok(before.ready.document.fileName.endsWith('.pdf'));
  const state = store.read();
  state.templates[0].name = 'Переименовано';
  const row = state.rows.find((r) => r.id === request.rowId);
  row.snapshot.name = 'Изменена текущая карточка';
  state.people.find((p) => p.id === 'w2').name = 'Новое имя';
  state.people.find((p) => p.id === 'w2').objects = [];
  store.save(state);
  const raw = [...map.values()][0];
  assert.deepEqual(await api.getApartmentArchive(request), before);
  assert.equal([...map.values()][0], raw);
  await assert.rejects(api.startAssembly({ ...request, expectedRevision: 0 }), {
    code: 'FORBIDDEN',
  });
  assert.equal([...map.values()][0], raw);
  const engineer = state.people.find((p) => p.id === 'engineer');
  engineer.objects = [];
  store.save(state);
  await assert.rejects(api.getApartmentArchive(request), { code: 'NOT_FOUND' });
});
test('only shipped apartments and non-production history for developer; missing historic evidence is not fabricated', async () => {
  const { api, store } = setup();
  await api.switchDemoAccount({ actorId: 'manager' });
  const external = await api.getApartmentArchive(request);
  assert.equal(external.responsible, 'Менеджер Демо');
  assert.ok(external.events.some((e) => e.text === 'Комплект принят жителем'));
  assert.deepEqual(external.ready.productionHistory, []);
  assert.equal((await api.getApartmentArchive({ ...request, rowId: 'a6' })).received, false);
  await assert.rejects(api.getApartmentArchive({ ...request, rowId: 'a5' }), { code: 'NOT_FOUND' });
  await assert.rejects(api.getApartmentArchive({ ...request, objectId: 'o2' }), {
    code: 'NOT_FOUND',
  });
  const state = store.read(),
    row = state.rows.find((r) => r.id === 'a7');
  row.residentAccount = 'not-for-list';
  row.bound = { live: 'not-for-list' };
  delete row.readySnapshot;
  store.save(state);
  const legacy = await api.getApartmentArchive(request);
  assert.equal(legacy.ready, null);
  assert.ok(legacy.received);
  const item = (await api.getRegistry()).rows.find((r) => r.id === 'a7');
  assert.ok(!JSON.stringify(item).includes('not-for-list'));
  assert.ok(!('handoffReceipt' in item));
});
test('HTTP archive uses only cabinet session + scoped query; mismatched row reply fails closed', async () => {
  const { api: demo } = setup(),
    dto = await demo.getApartmentArchive(request);
  const calls = [];
  const api = createHttpApplicationApi({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return Response.json(
        url.endsWith('/session')
          ? { actorId: 'engineer', role: 'engineer', displayName: 'Тест', csrfToken: 'test' }
          : dto,
      );
    },
  });
  assert.deepEqual(
    await api.getApartmentArchive({ ...request, actorId: 'forged', role: 'tech' }),
    dto,
  );
  assert.deepEqual(
    calls.map((r) => r.url),
    ['/api/cabinet/v1/session', '/api/cabinet/v1/archive/apartment'],
  );
  assert.deepEqual(JSON.parse(calls[1].options.body), request);
  await assert.rejects(api.getApartmentArchive({ ...request, rowId: 'another' }), {
    code: 'CONTRACT',
  });
});
