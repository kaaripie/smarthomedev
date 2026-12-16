import type { Row, Template } from '../types/domain.ts';
import type { WorkspaceFacts } from '../assembly_finish/workspace-facts.ts';
import type { KitDocument, SealModel } from '../assembly_finish/kit-document.ts';
// One record per readiness transition, written with the seal in the same transaction.
// The recipient's account, identity links, pairing tokens and photo storage refs are not evidence.
const copy = <T>(value: T): T => structuredClone(value);
const list = (value: unknown) => (Array.isArray(value) ? value : []);
const scalar = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

// Только реквизиты экземпляра, действительно привязанного к этой позиции.
// Технические идентификаторы сеансов и учётных записей в карточку не передаются.
export function workspacePositions(row: Row, template: Template) {
  const rooms = list(template.rooms);
  const roomName = (id: string) => rooms.find((room) => room.id === id)?.name || '';
  return list(template.positions).map((p) => {
    const head = String(p.type || '').startsWith('head-');
    const binding = head ? row.headBindings?.[p.code] : row.deviceBindings?.[p.code];
    const confirmed =
      binding?.deviceId &&
      binding.deviceId === row.bound?.[p.code] &&
      (!head || binding.status === 'confirmed');
    return {
      code: scalar(p.code),
      name: scalar(p.name || p.model),
      room: roomName(p.room),
      head,
      parent: scalar(p.parent),
      sn: confirmed ? scalar(binding.sn) : '',
      mac: confirmed ? scalar(binding.mac) : '',
      channels: list(p.channels).map((c) => ({
        index: scalar(c.index),
        name: scalar(c.name),
        room: roomName(c.room),
      })),
    };
  });
}

export interface ReadyRecordInput {
  row: Row;
  at: string;
  workerName?: unknown;
  document?: KitDocument | null;
  seal?: SealModel | null;
  facts?: WorkspaceFacts;
}

export type ReadyRecord = ReturnType<typeof captureReadyRecord>;

/**
 * Р-05: состояние шагов наладки на момент пломбы – та же полная карточка, только для чтения.
 * Отметки шагов, проверки и позиции с исполнителем и временем. Не входят: токены операций и
 * поиска (deviceOperation, headBindingFlow, uiTokens), рабочие сеансы и ссылки на бинарь фото.
 */
export const CARD_FIELDS = Object.freeze([
  // Признак пломбы нужен этапу «Упаковка»: та же проекция, что у живой карточки.
  'sealed',
  'tpl',
  'version',
  'worker',
  'snapshot',
  'assemblyStart',
  'bound',
  'headBindings',
  'headIdentityChecks',
  'headMarkings',
  'headCheckResults',
  'headCheckHistory',
  'deviceBindings',
  'deviceChecks',
  'deviceEvidence',
  'deviceFailures',
  'deviceSettingsApplied',
  'deviceSettingsUnknown',
  'pairingExtras',
  'pairingHistory',
  'physicalIdentities',
  'identity',
  'scenario',
  'checks',
  'finalChecks',
  'packing',
  'headStageHistory',
  'deviceStageHistory',
  'finishHistory',
] as const satisfies ReadonlyArray<keyof Row>);

export type CardState = Partial<Pick<Row, (typeof CARD_FIELDS)[number]>>;

/** Копия шагов наладки строки (CARD_FIELDS); у фото упаковки – без ссылки на бинарь. */
export function cardState(row: Row): CardState {
  const out = Object.fromEntries(
    CARD_FIELDS.filter((key) => row[key] !== undefined).map((key) => [key, copy(row[key])]),
  ) as CardState;
  // Ссылки на бинарь фото и служебные токены привязок в карточку не попадают.
  const strip = (value: unknown, key: string): void => {
    if (!value || typeof value !== 'object') return;
    delete (value as Record<string, unknown>)[key];
    Object.values(value as Record<string, unknown>).forEach((item) => strip(item, key));
  };
  strip(out.packing?.photos, 'ref');
  for (const field of ['headBindings', 'deviceBindings'] as const)
    Object.values((out[field] as Record<string, unknown> | undefined) || {}).forEach((b) =>
      strip(b, 'token'),
    );
  return out;
}

export function captureReadyRecord({
  row,
  at,
  workerName,
  document,
  seal,
  facts,
}: ReadyRecordInput) {
  const template = row.snapshot || ({} as Template);
  return copy({
    schema: 1,
    rowId: row.id,
    objectId: row.obj,
    at,
    number: scalar(row.number),
    floor: scalar(row.floor),
    section: scalar(row.section),
    template: scalar(template.name),
    version: scalar(template.version ?? row.version),
    worker: scalar(workerName),
    positions: workspacePositions(row, template),
    // Группы-папки той же версии, что и состав: карточка наладчика берёт их только отсюда.
    groups: list(template.groups).map((g) => ({
      name: scalar(g.name),
      members: list(g.members).map(scalar),
    })),
    ...(facts ? { facts } : {}),
    history: list(row.finishJournal)
      .filter((entry: { text?: unknown } | null) => entry?.text)
      .map((entry: { at?: unknown; text?: unknown }) => ({
        at: scalar(entry.at),
        text: scalar(entry.text),
      })),
    document: document || null,
    seal: seal || null,
    card: cardState(row),
  });
}
