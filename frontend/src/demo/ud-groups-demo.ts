// Эмулятор ручек групп УД для демо и тестов (сервер ЛК в демо). Дерево: дом → комнаты →
// группы устройств; устройство лежит в одной группе. Перенос – только в пределах одной комнаты.
import type { UdGroupGateway, UdGroupNode } from '../api/types/ud-groups.ts';

export class DemoUdError extends Error {
  declare status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function createDemoUdGroups({
  projectId,
  homeId,
  rooms,
  devices,
}: {
  projectId: string;
  homeId: string;
  /** id группы-комнаты УД → название. */
  rooms: Record<string, string>;
  /** id устройства УД → id группы-комнаты, где оно сейчас. */
  devices: Record<string, string>;
}) {
  const nodes = new Map<string, Omit<UdGroupNode, 'children'>>();
  nodes.set(homeId, { id: homeId, parentId: '', name: 'Дом', groupType: 'home' });
  for (const [id, name] of Object.entries(rooms))
    nodes.set(id, { id, parentId: homeId, name, groupType: 'room' });
  const place = new Map(Object.entries(devices));
  const calls: string[] = [];
  let seq = 0;
  const check = (p: string) => {
    if (p !== projectId) throw new DemoUdError(404, 'Проект УД не найден');
  };
  const roomOf = (id: string): string => {
    const n = nodes.get(id);
    if (!n) return '';
    return n.groupType === 'room' ? n.id : roomOf(n.parentId);
  };
  const tree = (id: string): UdGroupNode => {
    const n = nodes.get(id)!;
    return {
      ...n,
      children: [...nodes.values()].filter((c) => c.parentId === id).map((c) => tree(c.id)),
    };
  };
  const gateway: UdGroupGateway = {
    async getGroupsTree({ projectId: p, groupId }) {
      check(p);
      calls.push('GetGroupsTree');
      if (!nodes.has(groupId)) throw new DemoUdError(404, 'Группа не найдена');
      return structuredClone(tree(groupId));
    },
    async createGroup({ projectId: p, parentGroupId, name, groupType }) {
      check(p);
      calls.push('CreateGroup');
      if (nodes.get(parentGroupId)?.groupType !== 'room')
        throw new DemoUdError(400, 'Родитель группы – комната');
      const id = 'ud-grp-' + ++seq;
      nodes.set(id, { id, parentId: parentGroupId, name, groupType });
    },
    async updateDevicesGroups({ projectId: p, groupId, deviceIds }) {
      check(p);
      calls.push('UpdateDevicesGroups');
      const room = roomOf(groupId);
      if (!room) throw new DemoUdError(404, 'Группа не найдена');
      if (deviceIds.some((d) => !place.has(d) || roomOf(place.get(d)!) !== room))
        throw new DemoUdError(400, 'Устройства должны быть в комнате группы');
      for (const d of deviceIds) place.set(d, groupId);
      return { affected: deviceIds.length };
    },
    async updateGroupName({ projectId: p, groupId, name }) {
      check(p);
      calls.push('UpdateGroupName');
      const n = nodes.get(groupId);
      if (!n) throw new DemoUdError(404, 'Группа не найдена');
      n.name = name;
    },
    async deleteGroup({ projectId: p, homeId: h, groupId }) {
      check(p);
      calls.push('DeleteGroup');
      const n = nodes.get(groupId);
      if (h !== homeId || !n || n.groupType === 'room' || n.groupType === 'home')
        throw new DemoUdError(404, 'Группа не найдена');
      // Устройства удалённой группы возвращаются в её комнату.
      for (const [d, g] of place) if (g === groupId) place.set(d, n.parentId);
      nodes.delete(groupId);
    },
  };
  return {
    gateway,
    calls,
    /** Группа УД, где сейчас лежит устройство. */
    placeOf: (deviceId: string) => place.get(deviceId) || '',
    /** Переместить устройство между комнатами (как привязка/перенос в УД). */
    moveDevice: (deviceId: string, roomGroupId: string) => place.set(deviceId, roomGroupId),
  };
}
