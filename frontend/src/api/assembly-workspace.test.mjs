import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoStore } from './demo.ts';
import { createDemoApplicationApi } from '../demo/application-api.ts';
import { workspaceMatches } from './assembly-workspace-contract.ts';
import { assemblyWorkspace } from './assembly-workspace.ts';

const actors = ['admin', 'rp', 'engineer', 'w1', 'w2', 'rp2', 'dev', 'manager'];
// K11 – 303: заявка SRV-104 подтверждена, работы не начаты; K12 – 501: сервис SRV-103 в работе.
const categories = ['K1', 'K2', 'K3', 'K4', 'K5', 'K9', 'K11', 'K12', 'K14'];
const stageNames = ['preparation', 'heads', 'devices', 'tests', 'packing'];
function setup() {
  const map = new Map();
  const storage = { getItem: (k) => map.get(k) || null, setItem: (k, v) => map.set(k, v) };
  return { api: createDemoApplicationApi(storage), store: createDemoStore(storage) };
}
test('Карточка: матрица ролей и состояний сохраняет одну структуру, выборку объекта и запреты записи', async () => {
  const { api, store } = setup();
  const state = store.read();
  for (const actorId of actors) {
    await api.switchDemoAccount({ actorId });
    const registry = await api.getRegistry();
    const external = ['dev', 'manager'].includes(registry.session.role);
    for (const code of categories) {
      const row = state.rows.find((r) => r.kitStatus === code);
      assert.ok(row, code);
      const req = { objectId: row.obj, rowId: row.id };
      if (external && !row.shipped) {
        await assert.rejects(api.getApartmentWorkspace(req), { code: 'NOT_FOUND' });
        continue;
      }
      const dto = await api.getApartmentWorkspace(req);
      assert.equal(workspaceMatches(dto, req, registry.session), true, actorId + '/' + code);
      assert.deepEqual(Object.keys(dto.stages), stageNames);
      const actions = Object.values(dto.stages)
        .flatMap((s) => s.allowedActions)
        .concat(dto.positions.flatMap((p) => p.allowedActions))
        .filter((a) => !a.startsWith('download'));
      if (
        !['w1', 'w2', 'rp2'].includes(actorId) ||
        row.resident ||
        row.sealed ||
        (row.worker && row.worker !== actorId)
      )
        assert.deepEqual(actions, [], actorId + '/' + code);
      if (code === 'K2' && ['w1', 'w2'].includes(actorId))
        assert.ok(actions.includes('takeAvailableApartment'));
      if (row.resident) assert.equal(dto.source, 'snapshot');
      if (external) assert.equal(dto.externalId, '');
    }
    await assert.rejects(api.getApartmentWorkspace({ objectId: 'o2', rowId: 'a7' }), {
      code: 'NOT_FOUND',
    });
  }
});
test('Карточка: прежняя готовность не читает живой шаблон или активные реквизиты экземпляра', async () => {
  const { api, store } = setup(),
    rowId = 'a7',
    objectId = 'o1';
  const req = { rowId, objectId };
  const snapshot = await api.getApartmentWorkspace(req);
  const { session } = await api.getRegistry();
  const state = store.read(),
    row = state.rows.find((r) => r.id === rowId);
  row.deviceBindings = { R1: { sn: 'LIVE-SENTINEL', mac: 'LIVE-SENTINEL' } };
  row.snapshot = { name: 'LIVE-SENTINEL', positions: [] };
  const after = assemblyWorkspace(state, row, session, req);
  assert.deepEqual(after.positions, snapshot.positions);
  assert.equal(after.template, snapshot.template);
  assert.equal(JSON.stringify(after).includes('LIVE-SENTINEL'), false);
  assert.equal(workspaceMatches({ ...after, extra: 'secret' }, req, after), false);
  assert.equal(workspaceMatches({ ...after, rowId: 'other' }, req, after), false);
  delete row.readySnapshot;
  const missing = assemblyWorkspace(state, row, session, req);
  assert.equal(missing.source, 'missing');
  assert.equal(missing.hasComposition, false);
  assert.deepEqual(missing.positions, []);
  assert.deepEqual(missing.stages.packing.allowedActions, []);
});
test('Отсутствие архивной записи не стирает факт выбранного состава и не достраивает архив', async () => {
  const { api, store } = setup();
  // Отгруженный опломбированный комплект без архивной записи (демо-сид 302 её имеет – убираем).
  const state = store.read();
  delete state.rows.find((r) => r.id === 'a6').readySnapshot;
  store.save(state);
  await api.switchDemoAccount({ actorId: 'manager' });
  const dto = await api.getApartmentWorkspace({ objectId: 'o1', rowId: 'a6' });
  assert.equal(dto.source, 'missing');
  assert.equal(dto.hasComposition, true);
  assert.deepEqual(dto.positions, []);
});
test('Замороженная карточка: группы – из снимка готовности, даже если версия конфигурации другая', async () => {
  const { api, store } = setup();
  const { session } = await api.getRegistry();
  const state = store.read();
  const row = state.rows.find((r) => r.resident && r.readySnapshot);
  assert.ok(row);
  const base = assemblyWorkspace(state, row, session);
  const node = base.nodes.find((n) => n.type !== 'Головное устройство');
  assert.ok(node);
  const key = node.channel ? node.code + '~' + node.channel : node.code;
  row.readySnapshot.groups = [{ name: 'Свет', members: [key] }];
  // Живая конфигурация квартиры ушла на другую версию и без этой группы.
  row.snapshot = { ...(row.snapshot || {}), version: 999, groups: [] };
  const frozen = assemblyWorkspace(state, row, session);
  assert.equal(frozen.source, 'snapshot');
  const same = (n) => n.code === node.code && n.channel === node.channel;
  assert.equal(frozen.nodes.find(same).group, 'Свет');
  assert.equal(frozen.nodes.filter((n) => n.group).length, 1);
  // Снимок, записанный до поля groups: версия не совпадает – групп нет, чужие не подставляются.
  delete row.readySnapshot.groups;
  assert.deepEqual(
    assemblyWorkspace(state, row, session).nodes.filter((n) => n.group),
    [],
  );
});
