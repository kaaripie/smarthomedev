// Группы устройств в УД – только сервер ЛК. UI вызывает API ЛК (/api/cabinet/v1), а не УД.
// Ручки УД: GetGroupsTree, CreateGroup, UpdateDevicesGroups
// (POST /v2/horeca/devices/groups_replace, устройства одной комнаты), UpdateGroupName, DeleteGroup.
// Ниже – порт серверного адаптера в терминах ЛК; сопоставление с полями УД делает сервер.

/** Узел дерева групп УД (дом → комнаты → группы устройств). */
export interface UdGroupNode {
  id: string;
  parentId: string;
  name: string;
  /** Тип группы в УД; сопоставление typeId каталога → тип УД держит сервер (открытый вопрос). */
  groupType: string;
  children: UdGroupNode[];
}

/** Серверный адаптер ручек групп УД (projectId – проект УД объекта, homeId – дом квартиры). */
export interface UdGroupGateway {
  /** GetGroupsTree: поддерево от groupId (дом или комната). */
  getGroupsTree(input: { projectId: string; groupId: string }): Promise<UdGroupNode>;
  /** CreateGroup: группа создаётся в комнате (parentGroupId); id читается из GetGroupsTree. */
  createGroup(input: {
    projectId: string;
    parentGroupId: string;
    name: string;
    groupType: string;
  }): Promise<void>;
  /** UpdateDevicesGroups: перенос устройств в группу, только в пределах одной комнаты. */
  updateDevicesGroups(input: {
    projectId: string;
    groupId: string;
    deviceIds: string[];
  }): Promise<{ affected: number }>;
  /** UpdateGroupName. */
  updateGroupName(input: { projectId: string; groupId: string; name: string }): Promise<void>;
  /** DeleteGroup. */
  deleteGroup(input: { projectId: string; homeId: string; groupId: string }): Promise<void>;
}

/** Вход синхронизации групп квартиры (после создания комнат и привязки устройств). */
export interface UdGroupSyncInput {
  projectId: string;
  /** Корневая группа дома квартиры в УД. */
  homeId: string;
  /** Комнаты шаблона → группы-комнаты УД, созданные раньше групп устройств. */
  rooms: Record<string, string>;
  /** Группы устройств из конфигурации квартиры (Template.groups). */
  groups: Array<{ id: string; name: string; room: string; type: string; members: string[] }>;
  /** Устройство УД привязанного логического канала ('' – не привязан). */
  deviceIdOf: (key: string) => string;
  /** typeId каталога → тип группы УД. */
  groupTypeOf: (typeId: string) => string;
  /** Результат прошлой синхронизации: id группы ЛК → id группы УД. */
  known?: Record<string, string>;
}

/** Итог синхронизации: сопоставление групп, перенесённые устройства и расхождения. */
export interface UdGroupSyncResult {
  ids: Record<string, string>;
  moved: Record<string, number>;
  created: string[];
  renamed: string[];
  deleted: string[];
  issues: string[];
}
