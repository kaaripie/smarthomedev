// Серверная синхронизация групп устройств с УД на эмуляторе ручек групп.
import test from 'node:test';
import assert from 'node:assert/strict';
import { syncDeviceGroups, UD_GROUP_TEXT } from './ud-groups.ts';
import { createDemoUdGroups } from '../demo/ud-groups-demo.ts';

const setup = () =>
  createDemoUdGroups({
    projectId: 'p1',
    homeId: 'home',
    rooms: { 'ud-r1': 'Гостиная', 'ud-r2': 'Холл' },
    devices: { d1: 'ud-r2', d2: 'ud-r2', d3: 'ud-r1' },
  });
const group = { id: 'grp1', name: 'Весь свет', room: 'r2', type: 'S', members: ['S1~1', 'S2'] };
const input = (extra = {}) => ({
  projectId: 'p1',
  homeId: 'home',
  rooms: { r1: 'ud-r1', r2: 'ud-r2' },
  groups: [group],
  deviceIdOf: (key) => ({ 'S1~1': 'd1', S2: 'd2', 'S1~2': 'd3' })[key] || '',
  groupTypeOf: (type) => 'type:' + type,
  ...extra,
});

test('сборка: CreateGroup в комнате → readback GetGroupsTree → UpdateDevicesGroups', async () => {
  const ud = setup();
  const r = await syncDeviceGroups(ud.gateway, input());
  assert.deepEqual(ud.calls, [
    'GetGroupsTree',
    'CreateGroup',
    'GetGroupsTree',
    'UpdateDevicesGroups',
  ]);
  assert.deepEqual(r.ids, { grp1: 'ud-grp-1' });
  assert.deepEqual(r.moved, { grp1: 2 });
  assert.deepEqual(r.issues, []);
  assert.equal(ud.placeOf('d1'), 'ud-grp-1');
  const tree = await ud.gateway.getGroupsTree({ projectId: 'p1', groupId: 'ud-r2' });
  assert.deepEqual(
    tree.children.map((c) => [c.name, c.groupType]),
    [['Весь свет', 'type:S']],
  );
});

test('повтор с known идемпотентен; переименование – UpdateGroupName', async () => {
  const ud = setup();
  const first = await syncDeviceGroups(ud.gateway, input());
  ud.calls.length = 0;
  const again = await syncDeviceGroups(ud.gateway, input({ known: first.ids }));
  assert.deepEqual(again.created, []);
  assert.deepEqual(again.ids, first.ids);
  assert.ok(!ud.calls.includes('CreateGroup'));
  const renamed = await syncDeviceGroups(
    ud.gateway,
    input({ known: first.ids, groups: [{ ...group, name: 'Ночной свет' }] }),
  );
  assert.deepEqual(renamed.renamed, ['grp1']);
  const tree = await ud.gateway.getGroupsTree({ projectId: 'p1', groupId: 'ud-r2' });
  assert.equal(tree.children[0].name, 'Ночной свет');
});

test('расформирование – DeleteGroup; смена комнаты – пересоздание в новой комнате', async () => {
  const ud = setup();
  const first = await syncDeviceGroups(ud.gateway, input());
  const gone = await syncDeviceGroups(ud.gateway, input({ known: first.ids, groups: [] }));
  assert.deepEqual(gone.deleted, ['grp1']);
  assert.equal(ud.placeOf('d1'), 'ud-r2', 'устройства возвращаются в комнату');
  const again = await syncDeviceGroups(ud.gateway, input());
  ud.moveDevice('d1', 'ud-r1');
  ud.moveDevice('d2', 'ud-r1');
  const moved = await syncDeviceGroups(
    ud.gateway,
    input({ known: again.ids, groups: [{ ...group, room: 'r1' }] }),
  );
  assert.deepEqual(moved.deleted, ['grp1']);
  assert.deepEqual(moved.created, ['grp1']);
  assert.notEqual(moved.ids.grp1, again.ids.grp1);
  assert.equal(ud.placeOf('d2'), moved.ids.grp1);
});

test('непривязанные устройства и отсутствующая комната – расхождения, а не падение', async () => {
  const ud = setup();
  const r = await syncDeviceGroups(
    ud.gateway,
    input({
      deviceIdOf: (key) => (key === 'S2' ? 'd2' : ''),
      groups: [group, { ...group, id: 'grp2', name: 'Без комнаты УД', room: 'r9' }],
    }),
  );
  assert.deepEqual(r.moved, { grp1: 1 });
  assert.deepEqual(r.issues, [
    UD_GROUP_TEXT.noRoom('Без комнаты УД'),
    UD_GROUP_TEXT.unbound('Весь свет', 1),
  ]);
});

test('эмулятор: перенос устройств только в пределах комнаты группы', async () => {
  const ud = setup();
  const r = await syncDeviceGroups(ud.gateway, input());
  await assert.rejects(
    ud.gateway.updateDevicesGroups({ projectId: 'p1', groupId: r.ids.grp1, deviceIds: ['d3'] }),
    /в комнате группы/,
  );
});
