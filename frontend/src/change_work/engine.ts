/**
 * UC-12 · Чистые переходы работы по изменению конфигурации над черновиком состояния внутри
 * одной команды вызывающего модуля (не сохраняют, revision не увеличивают).
 * Эталон: прототип v8.12 (proto.js), последние определения: assignConfig, commitChange,
 * startAutoReturn, startChangeWork, prepareSelectiveUpdate, applySelectiveUpdate,
 * confirmChangeReturn, finishDisassembly, finishChangeWork, cancelChangeWork,
 * replacePlannedVersionWork, continueVersionWork, finalizeVersionWorks, finalizeReturnWorks.
 *
 * Связанная сервисная заявка — только через shipments_service/service-linked.ts (источник
 * истины — state.services, row.workCase/row.service — зеркало).
 */
import type {
  CabinetState,
  ChangeWork,
  DiffEntry,
  ReturnToWork,
  Row,
  ServiceRequest,
  Template,
  UnknownRecord,
} from '../types/domain.ts';
import type { Catalog } from '../template_editor/catalog.ts';
import { configuration } from '../template-versions.ts';
import { beginPhysicalRework } from '../returns/episode.ts';
import { trackStepResets } from '../assembly_finish/step-journal.ts';
import { openRequestFor } from '../shipments_service/service-rules.ts';
import { detachPlan, remainingDiff, successor } from './transition.ts';
import { configDiff } from '../templates/report.ts';
import { catalogV812 } from '../template_editor/catalog.ts';
import { resetDeviceResults } from '../api/device-checks.ts';
import { stopPairingForPause } from '../api/pairing-pause.ts';
import {
  LinkedServiceError,
  linkedServiceFor,
  mirrorLinkedService,
  openLinkedServiceRequest,
  startLinkedService,
  withdrawLinkedService,
} from '../shipments_service/service-linked.ts';

export class ChangeWorkError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const clone = <T>(value: T): T => structuredClone(value);
const record = (value: unknown): value is UnknownRecord =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));
const CLOSED = ['Завершена', 'Отменена'];
export const isActive = (row: Row) =>
  Boolean(row?.changeWork && !CLOSED.includes(row.changeWork.status));
export const isHeadPosition = (p: { type?: unknown } | null | undefined) =>
  typeof p?.type === 'string' && p.type.startsWith('head-');

let catalog: Catalog | null = null;
/** proto configDiff(cfg(a), t). */
export const diffOf = (source: Template | null | undefined, target: Template) =>
  configDiff((catalog ||= catalogV812()), source, target);
/** proto intervention. */
export const intervention = (diff: DiffEntry[]) => diff.some((d) => d.type !== 'Описание');

/** Вид контекста (совпадает с api/version-decisions caseKind). */
export const workCaseKind = (row: Row) =>
  row.shipped
    ? 'service'
    : row.sealed || row.returnToWork?.status === 'Активен'
      ? 'rework'
      : 'assembly';

export const manualVersionEpisode = (state: CabinetState, row: Row) =>
  row.shipped
    ? openRequestFor(row, state.services || [])
    : row.returnToWork?.kind === 'manual' && row.returnToWork.status === 'Активен'
      ? row.returnToWork
      : null;

/** Истории этапов, по которым assembly_finish вычисляет stepsDone. */
const STAGE_HISTORIES: Array<keyof Row> = [
  'headStageHistory',
  'deviceStageHistory',
  'finishHistory',
];

/** Сбор всех результатов сборки по коду позиции (bound и физические привязки — отдельно). */
const PER_CODE_RESULTS: Array<keyof Row> = ['headIdentityChecks', 'headMarkings'];

function linked<T>(call: () => T): T {
  try {
    return call();
  } catch (error) {
    if (error instanceof LinkedServiceError) throw new ChangeWorkError('CONFLICT', error.message);
    throw error;
  }
}

function nextWorkId(state: CabinetState) {
  const used = new Set(
    state.rows.flatMap((row) => [
      row.changeWork?.id,
      ...(row.changeHistory || []).map((item) => item?.id),
    ]),
  );
  let sequence = state.workSequence ?? 0;
  if (!Number.isSafeInteger(sequence) || sequence < 0)
    throw new ChangeWorkError('CORRUPT', 'Повреждён счётчик заданий');
  do {
    sequence++;
    if (!Number.isSafeInteger(sequence))
      throw new ChangeWorkError('CORRUPT', 'Исчерпан счётчик заданий');
  } while (used.has(`tw${sequence}`));
  state.workSequence = sequence;
  return `tw${sequence}`;
}

/** Архив этапных историй: прежние отметки этапов не засчитываются новой конфигурации. */
function archiveStages(row: Row, work: ChangeWork, at: string) {
  const archived: UnknownRecord = {};
  for (const field of STAGE_HISTORIES) {
    const value = row[field];
    if (Array.isArray(value) && value.length) archived[field] = value;
    delete row[field];
  }
  if (Object.keys(archived).length) {
    work.archivedStages = [...(work.archivedStages || []), { at, ...clone(archived) }];
  }
}

/** Отметки итоговой проверки и упаковки (proto flowInvalidate(a,4) / steps.tests|packing). */
function dropFinish(row: Row, keepPacking: boolean) {
  delete row.finalChecks;
  if (!keepPacking) delete row.packing;
}

/** proto assignConfig. keep=false — полный сброс результатов текущей сборки. */
export function assignConfig(row: Row, target: Template, keep: boolean) {
  row.tpl = target.id;
  row.version = target.version;
  row.snapshot = clone(target);
  delete row.snapshot.revision;
  delete row.snapshot.layoutBehind;
  delete row.layoutNote;
  delete row.layoutPending;
  delete row.templateDecision;
  delete row.templateReason;
  delete row.targetTpl;
  if (keep) return;
  for (const field of ASSEMBLY_RESULTS) delete row[field];
  row.started = false;
  row.paused = false;
  row.sealed = false;
}

/**
 * Результаты сборки IC6, которые относятся к конкретной конфигурации (proto: bound, checks,
 * physicalIdentities, workflow). Журналы и истории событий сохраняются.
 */
export const ASSEMBLY_RESULTS: ReadonlyArray<keyof Row> = Object.freeze([
  'assemblyStart',
  'phase',
  'bound',
  'headBindings',
  'headBindingFlow',
  'headIdentityChecks',
  'headCheckResults',
  'headMarkings',
  'deviceBindings',
  'deviceChecks',
  'deviceEvidence',
  'deviceFailures',
  'deviceSettingsApplied',
  'pairingExtras',
  'finalChecks',
  'packing',
  'checks',
  'physicalIdentities',
  'workflow',
  'deviceOperation',
  'problem',
]);

/** proto startAutoReturn: доработка собранного неотгруженного комплекта. */
/** Контекст команды: исполнитель, время и ревизия записи. */
export interface WorkContext {
  actorId: string;
  actorName?: string;
  at: string;
  revision?: number;
}

function startAutoReturn(
  row: Row,
  work: ChangeWork,
  why: string | undefined,
  { actorId, actorName, at, revision }: WorkContext,
) {
  const resets = trackStepResets(row);
  const previous = row.readySnapshot;
  const sequence = (row.returnHistory || []).length + 1;
  row.returnToWork = {
    id: `RET-${work.id}-${sequence}`,
    initialWorker: row.worker || null,
    status: 'Активен',
    basis: why,
    by: actorId,
    byName: actorName || actorId,
    at,
    newBox: false,
    auto: true,
    workId: work.id,
    previousReadyAt: previous?.at || null,
  };
  row.sealed = false;
  row.started = true;
  row.paused = true;
  delete row.pending;
  row.problem = '';
  dropFinish(row, false);
  resets({ actorId, at, revision }, 'возврат на доработку');
}

/**
 * proto commitChange для начатой квартиры: назначение работы без изменения конфигурации.
 * kind: 'replace' | 'update'. Возвращает созданную работу.
 */
export function createWork(
  state: CabinetState,
  row: Row,
  {
    kind,
    target,
    diff,
    reason,
    actorId,
    actorName,
    at,
  }: WorkContext & {
    kind: ChangeWork['kind'];
    target: Template;
    diff: DiffEntry[];
    reason?: string;
  },
) {
  const source = configuration(row, state.templates);
  if (!source) throw new ChangeWorkError('BLOCKED', 'Не назначен опубликованный шаблон');
  const id = nextWorkId(state);
  const work: ChangeWork = {
    id,
    kind,
    status: 'Назначена',
    source: clone(source),
    target: clone(target),
    diff: clone(diff),
    reason,
    by: actorId,
    createdAt: at,
    wasSealed: Boolean(row.sealed),
    wasShipped: Boolean(row.shipped),
    returned: {},
    checks: {},
  };
  if (row.changeWork) row.changeHistory = [...(row.changeHistory || []), clone(row.changeWork)];
  row.changeWork = work;
  const caseKind = workCaseKind(row);
  const rework = caseKind === 'rework';
  const episode = kind === 'update' && manualVersionEpisode(state, row);
  if (kind === 'update' && caseKind !== 'assembly' && !episode)
    throw new ChangeWorkError('CONFLICT', 'Сначала откройте доработку или сервис');
  if (episode && caseKind === 'service') {
    episode.workId = id;
    work.serviceId = episode.id;
    mirrorLinkedService(state, episode as ServiceRequest);
  } else if (caseKind === 'service') {
    linked(() =>
      openLinkedServiceRequest(state, {
        rowId: row.id,
        workId: id,
        problem: reason,
        actorId,
        actorName,
        at,
      }),
    );
    work.createdService = true;
    work.serviceId = linkedServiceFor(state, id)?.id || null;
  } else {
    row.workCase = {
      id: `wc-${id}`,
      obj: row.obj,
      rowId: row.id,
      workId: id,
      kind: caseKind,
      status: 'Ожидает начала',
      requiresRepack: rework,
    };
    if (rework) row.rework = true;
  }
  row.templateDecision = 'rework';
  row.targetTpl = target.id;
  if (episode && rework) {
    work.wasSealed = false;
    episode.workId = id;
  } else if (rework) {
    work.wasSealed = false;
    work.autoReturn = true;
    startAutoReturn(row, work, reason, { actorId, actorName, at, revision: state.revision + 1 });
  }
  return work;
}

/** Закрыть R4-контекст работы (rework/assembly); сервисный закрывает зеркало заявки. */
function closeWorkCase(row: Row, workId: string, status: string, at: string) {
  if (row.workCase?.workId !== workId || row.workCase.kind === 'service') return;
  row.workCaseHistory = [...(row.workCaseHistory || []), { ...row.workCase, status, closedAt: at }];
  if (row.workCase.kind === 'rework') delete row.rework;
  delete row.workCase;
}

/** proto startChangeWork (проверки — в rules.startReason). */
export function startWork(state: CabinetState, row: Row, { actorId, at }: WorkContext) {
  const work = row.changeWork!;
  stopPairingForPause(state, row, actorId);
  work.sourceState = clone({
    bound: row.bound || {},
    headBindings: row.headBindings || {},
    deviceBindings: row.deviceBindings || {},
    physicalIdentities: row.physicalIdentities || {},
    sealed: Boolean(row.sealed),
    phase: row.phase || null,
  });
  work.status = 'Работы начаты';
  work.startedAt = at;
  work.physicalStarted = true;
  beginPhysicalRework(row, { actorId, at, revision: state.revision + 1 });
  row.worker = actorId;
  row.started = true;
  row.paused = false;
  if (linkedServiceFor(state, work.id)) {
    linked(() => startLinkedService(state, { workId: work.id, actorId, at }));
  } else if (row.workCase?.workId === work.id) {
    row.workCase = { ...row.workCase, status: 'В работе', startedAt: at, workerId: actorId };
  }
  if (work.kind !== 'replace') prepareSelectiveUpdate(state, row, { actorId, at });
}

/** proto prepareSelectiveUpdate. */
export function prepareSelectiveUpdate(state: CabinetState, row: Row, ctx: WorkContext) {
  const work = row.changeWork!;
  work.pendingDetach = detachPlan(work.source?.positions, work.target?.positions, row.bound);
  if (!work.pendingDetach.length) applySelectiveUpdate(state, row, ctx);
}

function dropCode(row: Row, code: string, { binding }: { binding: boolean }) {
  if (binding) {
    for (const field of [
      'bound',
      'headBindings',
      'headBindingFlow',
      'deviceBindings',
      'physicalIdentities',
    ] as const) {
      const value = row[field];
      if (record(value)) {
        const next = { ...value };
        delete next[code];
        (row as Record<keyof Row, unknown>)[field] = next;
      }
    }
  }
  for (const field of PER_CODE_RESULTS) {
    const value = row[field];
    if (record(value)) {
      const next = { ...value };
      delete next[code];
      (row as Record<keyof Row, unknown>)[field] = next;
    }
  }
  resetDeviceResults(row, code);
}

/**
 * proto applySelectiveUpdate. Незатронутые назначения и результаты сохраняются; затронутые
 * позиции (и дочерние) перепроверяются; итоговые проверки и (кроме отгруженного) упаковка
 * сбрасываются; этапы heads/devices/tests проходятся заново.
 */
export function applySelectiveUpdate(state: CabinetState, row: Row, { actorId, at }: WorkContext) {
  const resets = trackStepResets(row);
  const work = row.changeWork!;
  const old = work.source;
  const target = work.target;
  const diff = work.diff || [];
  const affected = new Set(diff.flatMap((d) => d.codes || []));
  const headChanged = diff.some((d) => d.type === 'Головные устройства');
  const layout = diff.some((d) => d.type === 'Названия и размещение');
  if (layout || headChanged) for (const p of target.positions) affected.add(p.code);
  for (const p of target.positions) if (affected.has(p.parent as string)) affected.add(p.code);
  const oldMap = new Map(old.positions.map((p) => [p.code, p]));
  const removed = old.positions.filter((p) => !target.positions.some((q) => q.code === p.code));
  const rebind = target.positions.filter((p) => {
    const was = oldMap.get(p.code);
    return was && (was.model !== p.model || was.type !== p.type || was.parent !== p.parent);
  });
  work.tasks = diff.map((d) => d.label);
  work.affected = [...affected].filter((code) => target.positions.some((p) => p.code === code));
  if (!Array.isArray(work.pendingDetach)) {
    work.pendingDetach = [
      ...new Set([...removed, ...rebind].filter((p) => row.bound?.[p.code]).map((p) => p.code)),
    ];
  }
  if (work.pendingDetach.length) {
    work.tasks.unshift(
      'Отключить/вернуть в рабочий B2C заменяемые и удаляемые приборы: ' +
        work.pendingDetach.join(', '),
    );
    work.detachConfirmed = false;
  }
  for (const p of [...removed, ...rebind]) dropCode(row, p.code, { binding: true });
  assignConfig(row, target, true);
  for (const code of affected) dropCode(row, code, { binding: false });
  if (diff.some((d) => d.type === 'Дополнительные проверки'))
    work.tasks.push('Выполнить новые и изменённые дополнительные проверки');
  archiveStages(row, work, at);
  dropFinish(row, Boolean(row.shipped));
  row.sealed = false;
  row.phase = row.assemblyStart ? 'heads' : null;
  resets({ actorId, at, revision: state.revision + 1 }, 'применена новая версия шаблона');
  work.status = 'Применена';
  work.appliedAt = at;
}

/** proto confirmChangeReturn (ДЕМО): возврат экземпляра в B2C. */
export function returnDevice(
  state: CabinetState,
  row: Row,
  code: string,
  { actorId, at }: WorkContext,
) {
  const work = row.changeWork!;
  const resets = trackStepResets(row);
  const identity = {
    deviceId: row.bound![code],
    sn: row.physicalIdentities?.[code]?.sn || row.headBindings?.[code]?.sn || '',
    model:
      row.physicalIdentities?.[code]?.model ||
      row.headBindings?.[code]?.model ||
      work.source.positions.find((p) => p.code === code)?.model ||
      '',
  };
  work.returned = {
    ...(work.returned || {}),
    [code]: { ...identity, by: actorId, at, demo: true },
  };
  state.b2cReturns = [
    ...(state.b2cReturns || []),
    { work: work.id, rowId: row.id, code, ...identity, account: actorId, demo: true },
  ];
  const bound = { ...row.bound };
  delete bound[code];
  row.bound = bound;
  if (record(row.headBindings)) {
    const heads = { ...row.headBindings };
    delete heads[code];
    row.headBindings = heads;
  }
  if (record(row.headBindingFlow)) {
    // Возвращённая колонка проходит Hn заново: прежние шаги приложения/S/N недействительны.
    const flows = { ...row.headBindingFlow };
    delete flows[code];
    row.headBindingFlow = flows;
  }
  if (record(row.deviceBindings)) {
    const devices = { ...row.deviceBindings };
    delete devices[code];
    row.deviceBindings = devices;
  }
  resets(
    { actorId, at, revision: state.revision + 1 },
    'возврат ' + code + ' при изменении шаблона',
  );
  if (work.kind !== 'replace' && (work.pendingDetach || []).every((c) => !row.bound![c]))
    applySelectiveUpdate(state, row, { actorId, at });
}

/** proto finishDisassembly: новая конфигурация, все прежние проверки сброшены, шаг 1. */
export function finishDisassembly(state: CabinetState, row: Row, { actorId, at }: WorkContext) {
  const work = row.changeWork!;
  const resets = trackStepResets(row);
  archiveStages(row, work, at);
  assignConfig(row, work.target, false);
  resets({ actorId, at, revision: state.revision + 1 }, 'завершена разборка комплекта');
  row.changeWork = work;
  work.tasks = ['Начать наладку новой конфигурации с первого шага'];
  work.checks = {};
  work.status = 'Применена';
  work.appliedAt = at;
  // proto: started=true, view=0 («Подготовка»). В IC6 шаг 1 — startAssembly, который требует
  // started=false и пустой assemblyStart; занятость наладчика держит workCase «В работе».
  row.started = false;
  row.paused = false;
  row.sealed = false;
}

/** proto finishChangeWork после проверок (rules.finishTechnicalReason). */
export function finishTechnical(row: Row, { at }: { at: string }) {
  const work = row.changeWork!;
  work.technicalComplete = true;
  work.technicalCompletedAt = at;
  return work.nextTarget ? 'continue' : 'packing';
}

/** Перепривязать связанную заявку к новой работе (proto: service.workId = new.id). */
function relinkService(
  state: CabinetState,
  row: Row,
  fromId: string,
  toId: string,
  problem?: string,
) {
  const request = linkedServiceFor(state, fromId);
  if (!request) return;
  request.workId = toId;
  if (problem && row.changeWork?.createdService && request.status === 'На подтверждении')
    request.problem = problem;
  mirrorLinkedService(state, request);
}

function relinkCase(row: Row, fromId: string, toId: string) {
  if (row.workCase?.workId !== fromId || row.workCase.kind === 'service') return;
  row.workCase = { ...row.workCase, id: `wc-${toId}`, workId: toId };
  if (row.returnToWork?.workId === fromId) row.returnToWork = { ...row.returnToWork, workId: toId };
}

/** proto continueVersionWork: безопасный переход на nextTarget без промежуточной упаковки. */
export function continueVersionWork(state: CabinetState, row: Row, { actorId, at }: WorkContext) {
  const old = row.changeWork!;
  const queued = old.nextTarget!;
  const target = clone(queued.template);
  const current = clone(configuration(row, state.templates));
  const direct = diffOf(current, target);
  const net = diffOf(old.source, target);
  const diff = remainingDiff(old, direct, net);
  old.status = 'Завершена';
  old.withoutPacking = true;
  old.finishedAt = at;
  old.continuation = target.id;
  old.remainingTasks = (old.tasks || []).filter((_, i) => !old.checks?.[i]);
  row.changeHistory = [...(row.changeHistory || []), clone(old)];
  const id = nextWorkId(state);
  row.changeWork = successor(old, {
    reason: [`Продолжение согласованной доработки до v${target.version}`, target.reason]
      .filter(Boolean)
      .join(': '),
    id,
    newBox: old.newBox,
    source: current!,
    target,
    diff,
    physicalStarted: true,
    startedAt: at,
    createdAt: queued.at,
    by: queued.by,
    status: 'Работы начаты',
  });
  relinkService(state, row, old.id, id);
  relinkCase(row, old.id, id);
  for (const d of row.versionDecisions || [])
    if (d.version === target.version && d.family === target.family && !d.canceled) {
      d.workId = id;
      d.queued = false;
    }
  row.started = true;
  row.paused = false;
  row.targetTpl = target.id;
  prepareSelectiveUpdate(state, row, { actorId, at });
}

/** proto replacePlannedVersionWork: замена назначенной неначатой работы сводной. */
export function replacePlannedVersionWork(
  state: CabinetState,
  row: Row,
  target: Template,
  { actorId, at }: WorkContext,
) {
  const old = row.changeWork!;
  const current = configuration(row, state.templates);
  const diff = diffOf(current, target);
  old.status = 'Отменена';
  old.supersededBy = target.id;
  old.finishedAt = at;
  row.changeHistory = [...(row.changeHistory || []), clone(old)];
  const id = nextWorkId(state);
  if (!intervention(diff)) {
    assignConfig(row, target, true);
    row.changeWork = {
      id,
      kind: 'update',
      source: clone(old.source),
      target: clone(target),
      diff,
      reason: target.reason || 'Сводное обновление без работ',
      status: 'Завершена',
      finishedAt: at,
    };
    const request = linkedServiceFor(state, old.id);
    if (request && old.createdService)
      linked(() =>
        withdrawLinkedService(state, {
          workId: old.id,
          at,
          comment: 'Сводное сравнение не требует работ; прежний план не начинался',
        }),
      );
    if (request && !old.createdService) {
      request.workId = null;
      mirrorLinkedService(state, request);
    }
    closeWorkCase(row, old.id, 'Отозвана', at);
    return row.changeWork;
  }
  row.changeWork = successor(old, {
    id,
    diff,
    status: 'Назначена',
    reason: target.reason || `Применение v${target.version}`,
    source: clone(current)!,
    target: clone(target),
    by: actorId,
    createdAt: at,
    wasSealed: old.wasSealed || Boolean(row.sealed),
    wasShipped: old.wasShipped || Boolean(row.shipped),
  });
  relinkService(state, row, old.id, id, row.changeWork.reason);
  relinkCase(row, old.id, id);
  row.targetTpl = target.id;
  row.templateDecision = 'rework';
  return row.changeWork;
}

/** proto cancelChangeWork (проверки — в rules.cancelReason). */
export function cancelWork(state: CabinetState, row: Row, { at }: { at: string }) {
  const work = row.changeWork!;
  for (const d of row.versionDecisions || []) if (d.workId === work.id) d.canceled = true;
  if (work.createdService)
    linked(() =>
      withdrawLinkedService(state, { workId: work.id, at, comment: 'Отмена до начала изменений' }),
    );
  else if (work.serviceId) {
    const request = linkedServiceFor(state, work.id);
    if (request) {
      request.workId = null;
      mirrorLinkedService(state, request);
    }
  }
  work.status = 'Отменена';
  work.canceledAt = at;
  delete row.targetTpl;
  delete row.templateDecision;
  closeWorkCase(row, work.id, 'Отозвана', at);
}

/**
 * proto finalizeVersionWorks + finalizeReturnWorks для одной квартиры. gate — finishGate(...).gate
 * (assembly_finish). Вызывается после пломбы в той же транзакции. Возвращает true при закрытии.
 */
export function finalizeChangeWork(
  state: CabinetState,
  row: Row,
  {
    at,
    gate,
    pending = false,
  }: {
    at: string;
    gate: { positionsComplete?: boolean; finalReady?: boolean } | null | undefined;
    pending?: boolean;
  },
) {
  const work = row.changeWork;
  if (!work || work.status !== 'Применена' || !work.technicalComplete || work.nextTarget)
    return false;
  // Сервис закрывает только исполнитель с перечнем и видом работ, а не упаковка.
  if (linkedServiceFor(state, work.id)) return false;
  if (!(row.sealed || row.shipped) || row.resident || pending) return false;
  if (row.tpl !== work.target.id || !gate?.positionsComplete || !gate.finalReady) return false;
  if (row.shipped && !row.sealed) {
    row.sealed = true;
    row.paused = false;
  }
  work.status = 'Завершена';
  work.finishedAt = at;
  row.started = false;
  delete row.targetTpl;
  delete row.templateDecision;
  closeWorkCase(row, work.id, 'Завершена', at);
  const ret = row.returnToWork;
  if (ret?.status === 'Активен' && ret.kind !== 'manual' && row.sealed) {
    const finished: ReturnToWork = {
      ...ret,
      status: 'Завершён',
      finishedAt: at,
      finishedBy: row.worker || null,
    };
    row.returnToWork = finished;
    row.returnHistory = [...(row.returnHistory || []), clone(finished)];
  }
  return true;
}
