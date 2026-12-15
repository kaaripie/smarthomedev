/**
 * Внутренняя модель состояния кабинета: хранилище эмулятора и вход доменных функций.
 * Это не DTO API: публичные формы запросов и ответов см. api/types. Поля выведены из
 * фактического кода; необязательность отражает то, что поле появляется только на части пути
 * квартиры или только в одной из схем хранения.
 */

import type { PackingState } from '../assembly_finish/packing.ts';
import type { ReadyRecord } from '../archive/ready-record.ts';
import type { FinalResults } from '../assembly_finish/final-checks.ts';

export type UnknownRecord = Record<string, unknown>;

/** Роль сотрудника. */
export type Role = 'engineer' | 'rp' | 'admin' | 'tech' | 'dev' | 'manager';

/** Статус комплекта схемы хранения 3 (K4d – долгая пауза). */
export type KitStatus =
  | 'K1'
  | 'K2'
  | 'K3'
  | 'K4'
  | 'K4d'
  | 'K5'
  | 'K6'
  | 'K7'
  | 'K8'
  | 'K9'
  | 'K10'
  | 'K11'
  | 'K12'
  | 'K13'
  | 'K14';

/** Сотрудник в сессии (подтверждённый сервером или учебный аккаунт эмулятора). */
export interface Actor {
  role: Role;
  actorId: string;
  roles?: Role[];
  displayName?: string;
  objectIds?: string[];
  objectId?: string;
}

/** Подтверждённая сессия сотрудника, с которой вызываются методы API кабинета. */
export interface Session {
  actorId: string;
  role: Role;
  roles?: Role[];
  displayName?: string;
  objectIds: string[];
}

/** Вход операций с актором шаблонов: роль и учётная запись демонстрационной сессии. */
export interface ActorInput {
  role?: string;
  actorId?: string;
  [extra: string]: unknown;
}

/** Минимальное представление для разрешения актора: учётные записи и объекты. */
export interface ActorView {
  people: Person[];
  objects: CabinetObject[];
}

/** Разрешение актора оболочкой (авторитетная сессия) или по state.people. */
export type ResolveActor = (input: ActorInput, view: ActorView) => Person | null | undefined;

/** Экземпляр ошибки API: машинный код и текст для пользователя. */
export type ApiErrorInstance = Error & { code: string };

/** Класс ошибки API, который эмулятор передаёт методам областей. */
export type ApiErrorClass = new (code: string, message: string) => ApiErrorInstance;

/** Хранилище ключ–значение эмулятора (localStorage, sessionStorage или обёртка над ними). */
export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Параметры записи хранилища эмулятора. */
export interface SaveOptions {
  replace?: boolean;
}

/** Доступ методов области к хранилищу эмулятора. */
export interface StoreDeps {
  read: () => CabinetState;
  save: (state: CabinetState, options?: SaveOptions) => void;
  ApiError: ApiErrorClass;
}

/** Запись журнала строки: общий вид историй этапов, назначений и событий. */
export interface HistoryEntry {
  at?: string;
  actorId?: string;
  revision?: number;
  action?: string;
  text?: string;
  detail?: string;
  reason?: string;
  key?: string;
  by?: string;
  from?: string;
  to?: string;
  workerName?: string | null;
  workerId?: string | null;
  [extra: string]: unknown;
}

/** Значение настройки устройства (идентификатор варианта, число или флаг). */
export type SettingValue = string | number | boolean;

/** Логический канал многоканального прибора (positions[].channels[]). */
export interface PositionChannel {
  id?: string;
  index: number;
  name?: string;
  room?: string;
  settings?: Record<string, SettingValue>;
  apply?: Record<string, boolean>;
  [extra: string]: unknown;
}

/** Позиция состава шаблона (прибор или головное устройство). */
export interface Position {
  code: string;
  model: string;
  type: string;
  name?: string;
  room?: string;
  parent?: string | null;
  quantity?: number;
  channels?: PositionChannel[];
  params?: Record<string, SettingValue>;
  apply?: Record<string, boolean>;
  positionId?: string;
  [extra: string]: unknown;
}

/** Итоговые проверки комплекта (row.finalChecks). */
export interface FinalChecks {
  contextToken?: string;
  results?: Partial<FinalResults>;
  legacyIssues?: Record<string, { detail: string }>;
  [extra: string]: unknown;
}

/** Решение по новой версии шаблона для квартиры (row.versionDecisions[]). */
export interface VersionDecision {
  fromVersion?: number;
  family?: string;
  version?: number;
  target: string;
  choice: 'apply' | 'keep' | string;
  reason: string;
  by?: string;
  at: string;
  episodeId?: string;
  canceled?: boolean;
  workId?: string;
  withoutWorks?: boolean;
  queued?: boolean;
}

/** Комната плана шаблона. */
export interface Room {
  id: string;
  name: string;
  [extra: string]: unknown;
}

/**
 * Группа устройств шаблона (template.groups[]): исполнительные логические каналы одного типа
 * каталога в одной комнате. Участник – ключ канала ('S1' или 'S1~2'), канал – не более чем в
 * одной группе, участников не меньше двух. Комната участников всегда равна комнате группы.
 */
export interface DeviceGroup {
  id: string;
  name: string;
  /** Комната группы (не r0). */
  room: string;
  /** typeId каталога, общий для всех участников. */
  type: string;
  /** Ключи логических каналов в порядке добавления. */
  members: string[];
}

/** Обязательная проверка головного устройства Hn (template.headCheckPlan.checks[]). */
export interface HeadCheck {
  id: string;
  code?: string;
  title?: string;
  instruction?: string;
  expected?: string;
  [extra: string]: unknown;
}

/** План обязательных проверок Hn в снимке шаблона. */
export interface HeadCheckPlan {
  schema?: number;
  scope?: string;
  checks?: HeadCheck[];
  [extra: string]: unknown;
}

/** Результат проверки Hn (row.headCheckResults / row.headCheckHistory). */
export interface HeadCheckResult {
  id?: string;
  code?: string;
  expected?: string;
  passed?: boolean;
  observed?: string;
  contextToken?: string;
  actorId?: string;
  at?: string;
  revision?: number;
  templateId?: string | null;
  templateVersion?: number | null;
  evidence?: string;
  [extra: string]: unknown;
}

/** Проверка инженера шаблона (template.engineerChecks[]). */
export interface EngineerCheck {
  id?: string;
  key?: string;
  title: string;
  text: string;
  /** online | offline | additional */
  mode: string;
}

/** Строка условия ЕСЛИ (после normalizeScenarioData заполнены поля своего вида). */
export interface ScenarioCondition {
  kind: string;
  type?: string;
  join?: string;
  /** phrase */
  text?: string;
  /** datetime / weekly */
  date?: string;
  time?: string;
  days?: number[];
  timeZone?: string;
  /** device */
  device?: string;
  property?: string;
  operator?: string;
  value?: string;
  channel?: number;
}

/** Шаг ТОГДА (после normalizeScenarioData заполнены поля своего вида). */
export interface ScenarioAction {
  kind: string;
  type?: string;
  /** delay */
  seconds?: number;
  /** push / sms / speaker */
  text?: string;
  mode?: string;
  target?: string;
  /** scenario_status / run_scenario */
  scenarioId?: string;
  status?: string;
  /** device */
  device?: string;
  command?: string;
  channel?: number;
  /** group: id группы шаблона (DeviceGroup.id) */
  group?: string;
}

/** Сценарий в произвольной (в том числе прежней) форме — вход нормализации. */
export interface ScenarioInput {
  id?: string;
  name?: string;
  mode?: string;
  conditions?: ScenarioCondition[];
  actions?: ScenarioAction[];
  deviceLinks?: string[];
  /** Прежние форматы: voicePhrase(s), events, trigger, eventLogic, action, actionCommand. */
  [extra: string]: unknown;
}

/** Сценарий шаблона (schema 3). */
export interface StoredScenario extends ScenarioInput {
  id: string;
  name: string;
}

/** Позиция до выдачи кода или частичное описание (тип/модель/головное). */
export type PositionLike = Partial<Position>;

/** Ярлык на плане размещения: позиция (код ≤ 4 символов) или комната (название). */
export interface Pin {
  code: string;
  x: number;
  y: number;
  note?: string;
  size?: string;
}

/** Опубликованная редакция размещения, не перенесённая в черновик (template.layoutBehind). */
export interface LayoutBehind {
  rev?: number;
  summary: string[];
}

/** Пометка о редакции размещения в карточке квартиры (row.layoutNote / row.layoutPending). */
export interface LayoutNote {
  rev?: number;
  at: string;
  summary: string[];
  by?: string;
  reason?: string;
  seen?: boolean;
}

/** Актуальная редакция размещения vN.M опубликованной версии (template.revision). */
export interface TemplateLayoutRevision {
  rev: number;
  at: string;
  by: string;
  byName: string;
  reason: string;
  summary: string[];
}

/** Опубликованная или черновая версия шаблона (и снимок конфигурации квартиры). */
export interface Template {
  id: string;
  obj: string;
  family: string;
  name?: string;
  version: number;
  published?: boolean;
  archived?: boolean;
  rev?: number;
  revision?: TemplateLayoutRevision;
  layoutBehind?: LayoutBehind | false;
  layoutAt?: string;
  positions: Position[];
  rooms?: Room[];
  /** Группы устройств (DeviceGroup); отсутствие поля равно пустому списку. */
  groups?: DeviceGroup[];
  codeSeq?: Record<string, number>;
  scenarios?: StoredScenario[];
  image?: string | null;
  pins?: Pin[];
  engineerChecks?: EngineerCheck[];
  extra?: unknown;
  offlineChecks?: unknown;
  description?: string;
  notes?: string;
  reason?: string;
  baseSnapshot?: Template | null;
  changeReport?: DiffEntry[];
  pinSize?: string;
  headCheckPlan?: HeadCheckPlan;
  [extra: string]: unknown;
}

/** Строка сравнения конфигураций (configDiff): тип изменения, текст, затронутые коды. */
export interface DiffEntry {
  type: string;
  label: string;
  codes: string[];
  before: unknown;
  after: unknown;
}

/** Задание (работа) по изменению конфигурации квартиры, UC-12. */
export interface ChangeWork {
  id: string;
  kind: 'update' | 'replace';
  status: string;
  source: Template;
  target: Template;
  nextTarget?: { template: Template; by?: string; at?: string; [extra: string]: unknown } | null;
  reason?: string;
  tasks?: string[];
  checks?: Record<string, unknown>;
  diff?: DiffEntry[];
  pendingDetach?: string[];
  returned?: Record<string, UnknownRecord>;
  affected?: string[];
  by?: string;
  createdAt?: string;
  wasShipped?: boolean;
  withoutPacking?: boolean;
  continuation?: string;
  remainingTasks?: string[];
  supersededBy?: string;
  physicalStarted?: boolean;
  technicalComplete?: boolean;
  technicalCompletedAt?: string;
  wasSealed?: boolean;
  newBox?: boolean;
  autoReturn?: boolean;
  detachConfirmed?: boolean;
  createdService?: boolean;
  serviceId?: string | null;
  workerId?: string;
  workId?: string;
  sourceState?: UnknownRecord;
  archivedStages?: UnknownRecord[];
  startedAt?: string;
  appliedAt?: string;
  finishedAt?: string;
  canceledAt?: string;
  cancelReason?: string;
  [extra: string]: unknown;
}

/** Контекст работы по квартире (сборка, доработка, сервис). */
export interface WorkCase {
  kind: 'assembly' | 'rework' | 'service' | string;
  status?: string;
  workId?: string | null;
  workerId?: string | null;
  worker?: string | null;
  serviceId?: string;
  id?: string;
  requiresRepack?: boolean;
  [extra: string]: unknown;
}

/** Смена исполнителя открытого эпизода (сервис или возврат в работу). */
export interface WorkerChange {
  from?: string | null;
  to?: string;
  by?: string;
  at?: string;
}

/** Эпизод возврата в работу (ручной или по изменению). */
export interface ReturnToWork {
  kind?: 'manual' | string;
  status?: string;
  startedAt?: string;
  workId?: string;
  newBox?: boolean;
  id?: string;
  byTemplate?: boolean;
  workList?: string;
  workTypes?: string[];
  basis?: string;
  by?: string;
  byName?: string;
  byRole?: Role;
  at?: string;
  worker?: string;
  initialWorker?: string | null;
  previousConfig?: Partial<Row>;
  previousReadyAt?: string | null;
  pauses?: Array<{ at: string; by: string; reason: string; until?: string }>;
  finishedAt?: string;
  finishedBy?: string | null;
  workerChanges?: WorkerChange[];
  [extra: string]: unknown;
}

/** Сервисная заявка (state.services). */
export interface ServiceRequest {
  id: string;
  kind?: string;
  apt: string;
  status: string;
  origin?: string;
  managed?: boolean;
  by?: string;
  byName?: string;
  at?: string;
  problem?: string;
  place?: string;
  worker?: string | null;
  workId?: string | null;
  linkedWorkId?: string;
  decision?: {
    result?: string;
    by?: string;
    byName?: string;
    at?: string;
    comment?: string;
  } | null;
  startedAt?: string;
  startedBy?: string;
  completion?: string;
  completedAt?: string;
  completedBy?: string | null;
  withdrawnAt?: string;
  revokeComment?: string;
  byTemplate?: boolean;
  paused?: boolean;
  pauses?: ServicePause[];
  workTypes?: string[];
  initialWorker?: string | null;
  workerChanges?: WorkerChange[];
  [extra: string]: unknown;
}

/** Привязка экземпляра прибора или головного устройства к позиции (deviceBindings/headBindings). */
export interface DeviceBinding {
  deviceId: string;
  model?: string;
  sn?: string;
  head?: string;
  status?: string;
  via?: string;
  sessionId?: string;
  actorId?: string;
  at?: string;
  revision?: number;
  [extra: string]: unknown;
}

/** Отметка проверки позиции/канала для конкретного экземпляра (row.deviceChecks[key][kind]). */
export interface CheckMark {
  deviceId: string;
  actorId: string | null;
  at: string;
  revision: number;
}

/** Последнее событие или команда прибора (fresh). */
export interface DeviceEventRecord {
  at: string;
  detail: string;
  channel: number | null;
  deviceId: string;
  source: string;
}

/** Свидетельства работы прибора по позиции/каналу (row.deviceEvidence[key]). */
export interface DeviceEvidence {
  deviceId: string;
  commands: Record<string, { at: string; actorId?: string; channel: number | null }>;
  state?: string;
  seq?: number;
  fresh: DeviceEventRecord | null;
}

/** Сбой проверки канала (row.deviceFailures[key]). */
export interface DeviceFailure {
  observed: string;
  deviceId: string;
  actorId?: string;
  at: string;
  revision: number;
}

/** Применённые к экземпляру настройки (row.deviceSettingsApplied[code]). */
export interface SettingsApplied {
  deviceId: string;
  hash: string;
  actorId?: string;
  at: string;
  revision: number;
}

/** Долгая операция с прибором (row.deviceOperation). */
export interface DeviceOperation {
  id: string;
  kind: string;
  code: string;
  deviceId: string;
  actorId?: string;
  status: string;
  startedAt: string;
  deadlineAt: string;
  finishedAt?: string;
  pauseRequested: boolean;
  revision: number;
}

/** Долг неизвестного исхода применения настроек (state.deviceSettingsUnknown[deviceId]). */
export interface SettingsDebt {
  rowId?: string;
  code?: string;
  operationId?: string | null;
  kind?: string;
  actorId?: string;
  at?: string;
  revision?: number;
  deviceId?: string;
}

/** Сверка или маркировка головного устройства (row.headIdentityChecks / row.headMarkings). */
export interface HeadIdentityRecord {
  code: string;
  token: string | null;
  actorId?: string;
  at: string;
  revision: number;
  templateId?: string | null;
  templateVersion?: number | null;
  deviceId: string;
  sn?: string;
  model?: string;
  deviceLabel?: boolean;
  printed?: boolean;
  slotLabel?: boolean;
  evidence?: string;
}

/** Шаги первичной привязки колонки (row.headBindingFlow[code]). */
export interface HeadBindingFlow {
  appConfirmed?: { by?: string; at: string };
  serialConfirmed?: { sn: string; by?: string; at: string };
  serial?: string;
  [extra: string]: unknown;
}

/** Хаб в сервисном доме рабочего аккаунта Салют. */
export interface ServiceHub {
  deviceId: string;
  sn: string;
  model: string;
  name?: string;
}

/** Рабочий аккаунт Салют наладчика (state.headServiceAccounts[actorId]). */
export interface ServiceAccount {
  registered: boolean;
  email?: string;
  home: { name: string; hubs: ServiceHub[] } | null;
  [extra: string]: unknown;
}

/** Квитанция передачи жителю (UC-20), row.handoffReceipt. */
export interface HandoffReceipt {
  receivedAt?: string | null;
  responsibleName?: string | null;
  /** ISO-строка или метка времени, мс (прежние записи). */
  invitationIssuedAt?: string | number | null;
}

/** Запись отгрузки застройщику (shipmentRecord). */
export interface Shipment {
  id: string;
  obj: string;
  date: string;
  basis: string;
  apartmentIds: string[];
  numbers: Array<string | number>;
  items: Array<{
    id: string;
    number: string | number;
    section?: unknown;
    extra?: unknown;
    kit: string;
  }>;
  createdAt: string;
  createdBy: string;
  idempotencyKey?: string;
  [extra: string]: unknown;
}

/** Ссылка получения дома (10 минут) навигационного приглашения. */
export interface InvitationReceipt {
  token: string;
  createdAt: number;
  expiresAt: number;
  authenticated: boolean;
  [extra: string]: unknown;
}

/** Смена ответственного менеджера квартиры (row.responsibleLog). */
export interface ResponsibleChange {
  at: string;
  by: string;
  from: string | null;
  to: string | null;
}

/** Запись журнала приглашений жителя (state.residentAudit): без токенов и данных жителя. */
export interface ResidentAuditEntry {
  at: string;
  rowId: string | null;
  objectId?: string;
  actor: string;
  text: string;
}

/** Навигационное приглашение жителя (UC-19), state.residentInvitations. */
export interface ResidentInvitation {
  id: string;
  rowId: string;
  navToken: string;
  lifetime: string;
  createdAt: string;
  /** Метка времени, мс; null — без срока. */
  expiresAt: number | null;
  author?: string;
  revokedAt: string | null;
  revokedBy: { kind: 'staff' | 'resident'; id?: string } | null;
  revokeReason: string | null;
  replacedAt: string | null;
  receipt: InvitationReceipt | null;
  addressConfirmedAt?: string;
  receivedAt?: string;
  [extra: string]: unknown;
}

/** Сервисное обращение в строке реестра (row.service). */
export interface ServiceMirror {
  status?: string;
  worker?: string;
  workerLabel?: string;
  [extra: string]: unknown;
}

/** Состояние шаблона квартиры для реестра (projectTemplateState). */
export interface TemplateStateView {
  key: string;
  label: string;
  version?: number | null;
  pendingVersion?: number | null;
  continuation?: number | null;
  reason?: string;
  blocksFinalization?: boolean;
}

/** Пауза сервисной заявки (service.pauses[]). */
export interface ServicePause {
  at: string;
  by?: string;
  reason?: string;
  until?: string;
}

/** Лишний прибор, найденный поиском и не занявший позицию. */
export interface PairingExtra {
  deviceId: string;
  model: string;
  name: string;
  head: string;
  at: string;
}

/** Поиск устройств сопряжения по объекту (state.pairingSearches[obj]). */
export interface PairingSearch {
  id: string;
  obj: string;
  rowId: string;
  head: string;
  headDeviceId: string;
  actorId: string;
  active: boolean;
  startedAt?: string;
  expiresAt?: string;
  stoppedAt?: string;
  stopReason?: string;
  cancel?: string;
  targetCode?: string;
  foundCode?: string;
  [extra: string]: unknown;
}

/** Строка реестра квартир во внутреннем состоянии (после projectKitFlags). */
export interface Row {
  id: string;
  obj: string;
  number: string | number;
  floor?: number | string | null;
  section?: number | string | null;
  additional?: string;
  extra?: string;
  externalId?: string | null;
  kitStatus?: KitStatus;
  tpl?: string | null;
  version?: number | null;
  snapshot?: Template | null;
  /** Снимок готовности (captureReadyRecord), пишется вместе с пломбой. */
  readySnapshot?: ReadyRecord | null;
  worker?: string | null;
  responsible?: string | null;
  started?: boolean;
  paused?: boolean;
  sealed?: boolean;
  rework?: boolean;
  shipped?: boolean;
  /** Зеркало сервисного обращения в строке (сид или проекция реестра). */
  service?: boolean | ServiceMirror;
  resident?: boolean;
  shipdate?: string;
  basis?: string;
  changeWork?: ChangeWork | null;
  workCase?: WorkCase | null;
  returnToWork?: ReturnToWork | null;
  bound?: Record<string, string>;
  headBindings?: Record<string, DeviceBinding>;
  headBindingFlow?: Record<string, HeadBindingFlow>;
  headBindingHistory?: HistoryEntry[];
  deviceBindings?: Record<string, DeviceBinding>;
  physicalIdentities?: Record<string, UnknownRecord>;
  identity?: UnknownRecord;
  packing?: PackingState;
  finalChecks?: FinalChecks;
  deviceChecks?: Record<string, Record<string, CheckMark>>;
  deviceEvidence?: Record<string, DeviceEvidence>;
  deviceFailures?: Record<string, DeviceFailure>;
  deviceSettingsApplied?: Record<string, SettingsApplied>;
  /** Формат bd18d9e: долги по слоту, читаются fail-closed. */
  deviceSettingsUnknown?: Record<string, SettingsDebt>;
  deviceOperation?: DeviceOperation | null;
  pairingExtras?: PairingExtra[];
  pairingHistory?: HistoryEntry[];
  headMarkings?: Record<string, HeadIdentityRecord>;
  headIdentityChecks?: Record<string, HeadIdentityRecord>;
  headIdentityHistory?: HeadIdentityRecord[];
  headMarkingHistory?: HeadIdentityRecord[];
  headCheckResults?: Record<string, HeadCheckResult>;
  headCheckHistory?: HeadCheckResult[];
  scenario?: UnknownRecord;
  assemblyStart?: { actorId?: string; at?: string; [extra: string]: unknown } | null;
  checkInProgress?: string;
  checks?: UnknownRecord;
  phase?: string | null;
  needsReassignment?: boolean;
  manualReturnActive?: boolean;
  /** Проекция реестра: можно ли править параметры квартиры (UC-02). */
  paramsEditable?: boolean;
  workflow?: {
    steps?: Record<string, unknown>;
    failures?: Record<string, { detail?: string; [extra: string]: unknown }>;
    /** Артефакты упаковки в форме прототипа 8.12 (читает только эмулятор редактора). */
    packArtifacts?: { document?: unknown; [extra: string]: unknown };
    [extra: string]: unknown;
  };
  uiTokens?: {
    heads?: Record<string, string>;
    checks?: Record<string, string>;
    [extra: string]: unknown;
  };
  templateLabel?: string;
  templateFamily?: string;
  templateLayoutRevision?: number;
  templateState?: TemplateStateView;
  templateDecision?: string;
  templateDecisionVersion?: number;
  templateReason?: string;
  targetTpl?: string;
  layoutNote?: LayoutNote | null;
  layoutPending?: LayoutNote | null;
  layoutNotices?: UnknownRecord[];
  versionDecisions?: VersionDecision[];
  kitKey?: string;
  kitLabel?: string;
  /**
   * DTO реестра: состояние доработки до отгрузки (ручной возврат или работа по изменению на
   * собранном комплекте): assigned — назначена, не начата; active — в работе; paused — пауза.
   */
  reworkState?: 'assigned' | 'active' | 'paused';
  /** DTO реестра: срок длительной паузы K4 (longPauseDeadline), ISO или null. */
  longPauseAt?: string | null;
  kitFilter?: string;
  deliveryLabel?: string;
  workerLabel?: string;
  serviceLabel?: string;
  serviceWorkerLabel?: string;
  physicalCount?: number;
  logicalCount?: number;
  pending?: unknown;
  attentionReasons?: string[];
  pauseStartedAt?: string;
  pauseReason?: string;
  residentReceivedAt?: string;
  residentAccount?: string;
  residentExtra?: string;
  handoffReceipt?: HandoffReceipt;
  finishHistory?: HistoryEntry[];
  finishJournal?: HistoryEntry[];
  deviceStageHistory?: HistoryEntry[];
  headStageHistory?: HistoryEntry[];
  assignmentHistory?: HistoryEntry[];
  responsibleLog?: ResponsibleChange[];
  workSessionHistory?: HistoryEntry[];
  changeHistory?: ChangeWork[];
  changeWorkHistory?: HistoryEntry[];
  returnHistory?: ReturnToWork[];
  workCaseHistory?: WorkCase[];
}

/** Состояние хранилища кабинета (эмулятор). */
export interface CabinetState {
  schema?: number;
  revision: number;
  rows: Row[];
  templates: Template[];
  services?: ServiceRequest[];
  pairingSearches?: Record<string, PairingSearch>;
  objects: CabinetObject[];
  people: Person[];
  workers?: Array<{ id: string; name: string }>;
  shipments?: Shipment[];
  shipmentSequence?: number;
  /** Ключи идемпотентности отгрузок: `${actorId}:${key}` → id отгрузки. */
  shipmentIdempotency?: Record<string, { shipmentId: string }>;
  audit?: UnknownRecord[];
  registryAudit?: UnknownRecord[];
  residentAudit?: ResidentAuditEntry[];
  /** Квартиры в форме прототипа (= rows) для read-model «Шаблоны». */
  apartments?: Row[];
  /** Р-03/Р-04: id удалённых квартир (демо-набор сверяется с ними при чтении). */
  deletedApartmentIds?: string[];
  workSequence?: number;
  serviceSequence?: number;
  /** Ключи идемпотентности создания заявок: `${actorId}:${key}` → id заявки. */
  serviceIdempotency?: Record<string, string>;
  templateSequence?: number;
  apartmentCounter?: number;
  objectCounter?: number;
  personCounter?: number;
  headBindingCounter?: number;
  counter?: number;
  templateRevisions?: Record<string, number>;
  templateFamilies?: Record<string, UnknownRecord>;
  versionCounters?: Record<string, number>;
  /** Реестр кодов позиций: семейство → код → positionId. */
  codeLedger?: Record<string, Record<string, string>>;
  residentOrganizations?: Array<{ key: string; contact: OrganizationContact }>;
  residentInvitations?: ResidentInvitation[];
  headServiceAccounts?: Record<string, ServiceAccount>;
  objectInfo?: UnknownRecord;
  deviceSettingsUnknown?: Record<string, SettingsDebt>;
  /** Проекция GET /registry: rowId → code → статус долга. */
  settingsDebts?: Record<string, Record<string, { status: string; deviceId: string }>>;
  b2cReturns?: UnknownRecord[];
  workArchive?: UnknownRecord[];
  demoSeedVersion?: number | string;
  apiMode?: string;
  /** Проекция GET /registry (клиент): rowId → capability сервисной замены. */
  serviceContexts?: Record<string, unknown>;
}

/** Объект (жилой комплекс, отель) в справочнике кабинета. */
/** Контакт организации застройщика для жителя. */
export interface OrganizationContact {
  name?: string;
  phone?: string;
  email?: string;
  hours?: string;
  [extra: string]: unknown;
}

export interface CabinetObject {
  id: string;
  name: string;
  type?: string;
  address?: string;
  customer?: string;
  integrator?: string;
  timeZone?: string;
  enabled?: boolean;
  [extra: string]: unknown;
}

/** Аккаунт сотрудника в справочнике «Пользователи». */
export interface Person {
  id: string;
  name: string;
  email?: string;
  surname?: string;
  givenName?: string;
  roles: Role[];
  objects: string[];
  active: boolean;
  organization?: string;
  clientContact?: { name?: string; phone?: string; email?: string; hours?: string };
  [extra: string]: unknown;
}
