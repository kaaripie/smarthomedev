// Серверная синхронизация групп устройств квартиры с УД (эталон для бэкенда ЛК, UI не вызывает).
// Порядок на сборке: комнаты → CreateGroup (родитель – комната) → readback GetGroupsTree →
// UpdateDevicesGroups по группе после привязки устройств. Изменения шаблона: UpdateGroupName,
// DeleteGroup (группа расформирована или сменила комнату – тогда пересоздаётся в новой комнате).
import type {
  UdGroupGateway,
  UdGroupNode,
  UdGroupSyncInput,
  UdGroupSyncResult,
} from './types/ud-groups.ts';

export const UD_GROUP_TEXT = Object.freeze({
  noRoom: (name: string) => 'Комната группы «' + name + '» не создана в УД',
  notConfirmed: (name: string) => 'Группа «' + name + '» не подтверждена чтением дерева УД',
  unbound: (name: string, n: number) =>
    'Группа «' + name + '»: не привязано устройств – ' + n + ', перенос будет после привязки',
  moveMismatch: (name: string) => 'Группа «' + name + '»: УД перенесла не все устройства',
});

function index(root: UdGroupNode) {
  const byId = new Map<string, UdGroupNode>();
  const walk = (n: UdGroupNode) => {
    byId.set(n.id, n);
    for (const c of n.children || []) walk(c);
  };
  walk(root);
  return byId;
}

/** Синхронизация групп одной квартиры. Повторный вызов с known идемпотентен. */
export async function syncDeviceGroups(
  ud: UdGroupGateway,
  input: UdGroupSyncInput,
): Promise<UdGroupSyncResult> {
  const { projectId, homeId } = input;
  const out: UdGroupSyncResult = {
    ids: {},
    moved: {},
    created: [],
    renamed: [],
    deleted: [],
    issues: [],
  };
  const known = input.known || {};
  const wanted = new Map(input.groups.map((g) => [g.id, g]));
  let tree = index(await ud.getGroupsTree({ projectId, groupId: homeId }));

  // 1. Группы, которых больше нет в шаблоне, или сменившие комнату – удалить.
  for (const [lkId, udId] of Object.entries(known)) {
    const g = wanted.get(lkId);
    const node = tree.get(udId);
    if (!node) continue;
    if (g && node.parentId === input.rooms[g.room]) {
      out.ids[lkId] = udId;
      continue;
    }
    await ud.deleteGroup({ projectId, homeId, groupId: udId });
    out.deleted.push(lkId);
  }

  // 2. Переименовать существующие, создать недостающие в их комнатах.
  const pending: string[] = [];
  for (const g of input.groups) {
    const roomId = input.rooms[g.room];
    if (!roomId || !tree.has(roomId)) {
      out.issues.push(UD_GROUP_TEXT.noRoom(g.name));
      continue;
    }
    const udId = out.ids[g.id];
    if (udId) {
      if (tree.get(udId)!.name !== g.name) {
        await ud.updateGroupName({ projectId, groupId: udId, name: g.name });
        out.renamed.push(g.id);
      }
      continue;
    }
    await ud.createGroup({
      projectId,
      parentGroupId: roomId,
      name: g.name,
      groupType: input.groupTypeOf(g.type),
    });
    out.created.push(g.id);
    pending.push(g.id);
  }

  // 3. Readback: id созданных групп – по комнате и названию, без уже сопоставленных.
  if (pending.length || out.renamed.length) {
    tree = index(await ud.getGroupsTree({ projectId, groupId: homeId }));
    const claimed = new Set(Object.values(out.ids));
    for (const lkId of pending) {
      const g = wanted.get(lkId)!;
      const room = tree.get(input.rooms[g.room]);
      const node = room?.children.find((c) => c.name === g.name && !claimed.has(c.id));
      if (!node) {
        out.issues.push(UD_GROUP_TEXT.notConfirmed(g.name));
        continue;
      }
      claimed.add(node.id);
      out.ids[lkId] = node.id;
    }
  }

  // 4. Устройства – после привязки; все участники группы в одной комнате (правило шаблона).
  for (const g of input.groups) {
    const groupId = out.ids[g.id];
    if (!groupId) continue;
    const bound = g.members.map(input.deviceIdOf);
    const deviceIds = [...new Set(bound.filter(Boolean))];
    const missing = bound.filter((id) => !id).length;
    if (missing > 0) out.issues.push(UD_GROUP_TEXT.unbound(g.name, missing));
    if (!deviceIds.length) continue;
    const { affected } = await ud.updateDevicesGroups({ projectId, groupId, deviceIds });
    out.moved[g.id] = affected;
    if (affected !== deviceIds.length) out.issues.push(UD_GROUP_TEXT.moveMismatch(g.name));
  }
  return out;
}
