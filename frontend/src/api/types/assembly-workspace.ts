import type { SessionBlocker } from '../session-blockers.ts';
// DTO рабочего пространства квартиры: ответ getApartmentWorkspace
// (POST /api/cabinet/v1/apartments/workspace). Поля и допустимые значения выведены из
// проверки ответа клиентом (api/assembly-workspace-contract.ts): лишние или отсутствующие поля
// отвергаются целиком, поэтому все поля обязательны.

/** Этапы мастера сборки в порядке прохождения. */
export const WORKSPACE_STAGE_KEYS = [
  'preparation',
  'heads',
  'devices',
  'tests',
  'packing',
] as const;
export type WorkspaceStageKey = (typeof WORKSPACE_STAGE_KEYS)[number];

/** Действия уровня квартиры. */
export const WORKSPACE_ROW_ACTIONS = [
  'editParameters',
  'deleteApartment',
  'pause',
  'resume',
] as const;
export type WorkspaceRowAction = (typeof WORKSPACE_ROW_ACTIONS)[number];

/** Действия уровня позиции. */
export const WORKSPACE_POSITION_ACTIONS = [
  'bindHead',
  'returnHeadDevice',
  'confirmHeadIdentity',
  'confirmHeadMarking',
  'printHeadLabels',
  'startDevicePairing',
  'stopDevicePairing',
  'rejectPairedDevice',
  'applyDeviceSettings',
  'recordDeviceLabelPrint',
  'setDeviceCheck',
  'sendDeviceCommand',
  'recordChannelFailure',
  'retryChannel',
] as const;
export type WorkspacePositionAction = (typeof WORKSPACE_POSITION_ACTIONS)[number];

/** Действия по этапам. */
export const WORKSPACE_STAGE_ACTIONS = {
  preparation: ['takeAvailableApartment', 'startAssembly'],
  heads: ['recordHeadCheck'],
  devices: ['deviceWork', 'removeExtraDevice'],
  tests: ['checkKit', 'repeatFinalChecks'],
  packing: ['packKit', 'downloadKit', 'downloadSeal'],
} as const satisfies Record<WorkspaceStageKey, readonly string[]>;
export type WorkspaceStageAction<K extends WorkspaceStageKey = WorkspaceStageKey> =
  (typeof WORKSPACE_STAGE_ACTIONS)[K][number];

/** Разрешённые действия и причины недоступности (ключ — имя действия). */
export interface WorkspaceAccess<A extends string> {
  allowedActions: A[];
  blockers: Partial<Record<A, string>>;
}

export interface WorkspaceDevice {
  name: string;
  room: string;
}

/** Рецепт проверки сценария (итоговые проверки). */
export interface WorkspaceRecipe {
  issuesText: string;
  orBetweenBlocks: boolean;
  nonDevice: Array<{ label: string; value: string }>;
  groups: Array<Array<{ device: WorkspaceDevice | null; event: string }>>;
  actions: Array<{ target: WorkspaceDevice | null; detail: string }>;
}

export interface WorkspaceHeadCheck {
  id: string;
  title: string;
  instruction: string;
  expected: string;
  reason: string;
  passed: boolean;
  token: string;
  result: { actorId: string; at: string; observed: string } | null;
}

export interface WorkspaceHeadControl {
  code: string;
  model: string;
  token: string;
  verified: boolean;
  marked: boolean;
  reason: string;
  markReason: string;
  checks: WorkspaceHeadCheck[];
}

export interface WorkspaceChannelControl {
  index: string;
  canCommand: boolean;
  canCheckCommands: boolean;
  canCheckEvent: boolean;
  canFail: boolean;
  canRetry: boolean;
}

export interface WorkspaceDeviceControl {
  code: string;
  enabled: boolean;
  canCommand: boolean;
  canVerify: boolean;
  canApply: boolean;
  canPrint: boolean;
  canPrinted: boolean;
  canStick: boolean;
  channels: WorkspaceChannelControl[];
}

export interface WorkspaceFinishControls {
  rows: Array<{ key: string; allowed: boolean; requirementMet: boolean }>;
  flags: {
    pack0: boolean;
    pack1: boolean;
    pack3: boolean;
    sealreceived: boolean;
    sealglue: boolean;
  };
  photos: { devices: boolean; box: boolean; sealed: boolean };
}

export interface WorkspacePosition extends WorkspaceAccess<WorkspacePositionAction> {
  code: string;
  name: string;
  room: string;
  head: boolean;
  parent: string;
  sn: string;
  mac: string;
  channels: Array<{ index: string; name: string; room: string }>;
  /** «Заменить устройство» привязанной позиции; null — позиция не привязана или карточка-снимок. */
  replace: WorkspaceReplace | null;
}

export interface WorkspaceReplace {
  /** Головное: привязанные подчинённые устройства (коды); пока они есть, замена недоступна (Р-132). */
  dependents: string[];
  /** Почему заменить нельзя и кто это снимает; null — замена доступна. */
  blocker: SessionBlocker | null;
}

export type WorkspaceStage<K extends WorkspaceStageKey = WorkspaceStageKey> = {
  complete: boolean;
} & WorkspaceAccess<WorkspaceStageAction<K>>;

export interface WorkspaceCheck {
  key: string;
  name: string;
  description: string;
  scenario: boolean;
  recipe: WorkspaceRecipe | null;
  status: 'passed' | 'failed' | 'pending';
}

export interface WorkspaceNode {
  code: string;
  channel: string;
  name: string;
  room: string;
  label: string;
  type: string;
  bound: boolean;
  done: boolean;
  /** Группа устройств шаблона, в которую входит канал ('' – нет): для наладчика только папка. */
  group: string;
}

export type WorkspaceSource = 'live' | 'snapshot' | 'missing';

/** Ответ getApartmentWorkspace. */
export interface ApartmentWorkspace extends WorkspaceAccess<WorkspaceRowAction> {
  photos: Array<{ kind: 'devices' | 'box' | 'sealed'; code: string; uploadedAt: string }>;
  accessNote: string;
  headControls: WorkspaceHeadControl[];
  deviceControls: WorkspaceDeviceControl[];
  finishControls: WorkspaceFinishControls | null;
  objectId: string;
  rowId: string;
  actorId: string;
  role: string;
  revision: number;
  source: WorkspaceSource;
  hasComposition: boolean;
  template: string;
  version: string;
  worker: string;
  externalId: string;
  current: WorkspaceStageKey;
  stages: { [K in WorkspaceStageKey]: WorkspaceStage<K> };
  positions: WorkspacePosition[];
  checks: WorkspaceCheck[];
  packing: Array<{ key: string; name: string; checked: boolean }>;
  events: Array<{ at: string | null; text: string }>;
  history: Array<{ at: string | null; text: string }>;
  responsible: string;
  /** Р-130: показать «Вернуть в работу» (К5 до отгрузки, admin/rp/engineer интегратора). */
  returnPanel: boolean;
  pauseOther: { rowId: string; number: string } | null;
  /** Почему приостановленный комплект нельзя продолжить и кто это снимает; null — можно. */
  resumeBlocker: SessionBlocker | null;
  /** Что блокирует плашка: start — начало работы по изменению, resume — продолжение. */
  resumeBlockerAction: 'start' | 'resume' | null;
  /** Основание открытой работы по изменению: кто назначил, когда, что менять. */
  workBasis: WorkspaceWorkBasis[];
  /** «Возврат в работу» / «Сервис»: причина для назначенного наладчика; null — уведомления нет. */
  returnNotice: { kind: 'assembly' | 'service'; reason: string; stage: string } | null;
  nodes: WorkspaceNode[];
}

export interface WorkspaceWorkBasis {
  kind: 'change';
  id: string;
  /** «Обновление версии шаблона». */
  title: string;
  /** Что менять и почему; пустая строка — основания нет (это блокировка WORK_REASON_REQUIRED). */
  reason: string;
  author: string;
  at: string;
}

/** Запрос getApartmentWorkspace. */
export interface ApartmentWorkspaceRequest {
  objectId: string;
  rowId: string;
}
