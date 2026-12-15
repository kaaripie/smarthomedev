// Модель общего компонента «Структура квартиры» (ApartmentStructure): редактор шаблона и карточка
// наладки строят одни и те же комнаты, строки устройств и группы-папки. Режимы различаются только
// составом: в редакторе видны все комнаты (и пустые), у наладчика – только комнаты с устройствами.
import type { Catalog } from '../template_editor/catalog.ts';
import { isHead } from '../template_editor/catalog.ts';
import { deviceDescriptor, logicalPositions } from '../template_editor/compatibility.ts';
import { devicesCount, groupDescriptor, roomTree } from '../template_editor/groups.ts';
import { GROUP_SELECTION } from '../template_editor/editor-session.ts';
import type { Template } from '../types/domain.ts';

/**
 * Статус строки наладчика: маркер справа. Не назначен — серый кружок, назначен — зелёная рамка
 * без заливки, все проверки пройдены — зелёный с заливкой.
 */
export type EntryStatus = 'unassigned' | 'assigned' | 'checked';
export const entryStatusLabels: Record<EntryStatus, string> = {
  unassigned: 'Не назначено',
  assigned: 'Назначено',
  checked: 'Проверено',
};
export const installerStatus = (node: Pick<InstallerNode, 'bound' | 'done'>): EntryStatus =>
  node.done ? 'checked' : node.bound ? 'assigned' : 'unassigned';

/** Строка устройства: ярлык кода, название, поясняющие строки. */
export interface StructureEntry {
  key: string;
  code: string;
  /** Головное устройство – акцентный ярлык кода. */
  head: boolean;
  title: string;
  lines: string[];
  selected: boolean;
  /** Доступное имя строки; без него имя складывается из видимого текста. */
  ariaLabel?: string;
  status?: EntryStatus;
}

/** Группа-папка: заголовок (в редакторе – кнопка настроек группы) и устройства с полосой слева. */
export interface StructureGroup {
  key: string;
  name: string;
  caption: string;
  /** Заголовок выбирается (только редактор). */
  selectable: boolean;
  selected: boolean;
  items: StructureEntry[];
}

export interface StructureRoom {
  key: string;
  /** Идентификатор комнаты для настроек (только редактор). */
  roomId: string | null;
  name: string;
  count: number;
  items: StructureEntry[];
  groups: StructureGroup[];
}

/** Редактор шаблона: все комнаты черновика, включая пустые и «Без комнаты». */
export function editorStructure(
  cat: Catalog,
  draft: Template,
  selected: string | null | undefined,
): StructureRoom[] {
  return (draft.rooms || []).map((room) => {
    const tree = roomTree(cat, draft, room.id);
    const entry = (ep: (typeof tree.loose)[number]): StructureEntry => ({
      key: ep.key,
      code: ep.code,
      head: isHead(cat, ep),
      title: ep.name ?? '',
      lines: [deviceDescriptor(cat, ep)],
      selected: ep.key === selected,
    });
    return {
      key: room.id,
      roomId: room.id,
      name: room.name,
      count: tree.count,
      items: tree.loose.map(entry),
      groups: tree.groups.map((node) => {
        const key = GROUP_SELECTION + node.group.id;
        return {
          key,
          name: node.group.name,
          caption: 'Группа · ' + groupDescriptor(cat, node.group),
          selectable: true,
          selected: key === selected,
          items: node.items.map(entry),
        };
      }),
    };
  });
}

/** Счётчики редактора внизу структуры. */
export function editorCounters(cat: Catalog, draft: Template) {
  return [
    'Физических приборов: ' + (draft.positions || []).length,
    'Логических устройств: ' + logicalPositions(cat, draft).length,
  ];
}

/** Узел дерева наладчика (DTO getApartmentWorkspace.nodes). */
export interface InstallerNode {
  code: string;
  channel?: string | null;
  name?: string;
  room?: string;
  type: string;
  bound: boolean;
  done: boolean;
  group?: string;
}

/** Позиция комплекта наладчика: то, что нужно строке дерева. */
export interface InstallerPosition {
  code: string;
  head?: boolean;
  sn?: string | null;
  name?: string;
  model?: string;
  parent?: string;
}

export interface InstallerSelection {
  code: string | null;
  channel: string | null;
}

/** Ключ строки наладчика: прибор и канал. */
export const installerKey = (node: InstallerNode) => node.code + ':' + node.channel;

/**
 * Карточка наладки: комнаты в порядке узлов, пустые комнаты (и пустая «Без комнаты») не
 * показываются. Сначала устройства вне групп, затем группы-папки (для наладчика группа – только
 * папка, без настроек).
 */
export function installerStructure(
  rooms: Iterable<[string | null | undefined, InstallerNode[]]>,
  positions: InstallerPosition[],
  chosen: InstallerSelection,
): StructureRoom[] {
  return Array.from(rooms)
    .filter(([, nodes]) => nodes.length > 0)
    .map(([id, nodes]) => {
      const entries = (list: InstallerNode[]) =>
        list.map((n) => installerEntry(n, positions, chosen));
      const folders = new Map<string, InstallerNode[]>();
      for (const node of nodes) {
        if (!node.group) continue;
        if (!folders.has(node.group)) folders.set(node.group, []);
        folders.get(node.group)!.push(node);
      }
      return {
        key: id ?? 'other',
        roomId: null,
        name: id || 'Без комнаты',
        count: nodes.length,
        items: entries(nodes.filter((n) => !n.group)),
        groups: Array.from(folders, ([name, members]) => ({
          key: 'group:' + name,
          name,
          caption: 'Группа · ' + devicesCount(members.length),
          selectable: false,
          selected: false,
          items: entries(members),
        })),
      };
    });
}

function installerEntry(
  node: InstallerNode,
  positions: InstallerPosition[],
  chosen: InstallerSelection,
): StructureEntry {
  const p: InstallerPosition = positions.find((item) => item.code === node.code) || {
    code: node.code,
  };
  const title = node.name || p.name || p.model || '';
  const detail = p.sn ? 'S/N: ' + p.sn : node.bound ? 'Подключено' : 'Экземпляр не назначен';
  const status = installerStatus(node),
    state = entryStatusLabels[status];
  return {
    key: installerKey(node),
    code: node.code,
    head: Boolean(p.head),
    title,
    lines: [node.type + (p.parent ? ' · ' + p.parent : ''), detail],
    selected: node.code === chosen.code && (node.channel ?? null) === (chosen.channel ?? null),
    ariaLabel: node.code + ' · ' + title + ' ' + node.type + ' ' + detail + ' · ' + state,
    status,
  };
}

/** Счётчики наладчика внизу структуры. */
export function installerCounters(counters: {
  physicalBound: number;
  physicalTotal: number;
  logicalDone: number;
  logicalTotal: number;
}) {
  return [
    'Физических приборов: ' +
      counters.physicalBound +
      ' из ' +
      counters.physicalTotal +
      ' назначено',
    'Логических устройств: ' + counters.logicalDone + ' из ' + counters.logicalTotal + ' проверено',
  ];
}
