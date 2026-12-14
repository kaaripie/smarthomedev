import type { CabinetState, ChangeWork, DiffEntry, Role, Row } from '../types/domain.ts';
import type { PackingGate } from '../assembly_finish/packing.ts';
import { safePointReason } from '../api/pairing-pause.ts';
/**
 * UC-12 · Исполнение работы по смене шаблона (changeWork) — чистые правила без DOM и сети.
 * Эталон: прототип v8.12 (последние определения proto.js) changeGuard, changeConfigDialog, changePreview,
 * commitChange, changePanel, changeActor, startChangeWork, prepareSelectiveUpdate,
 * applySelectiveUpdate, confirmChangeReturn, finishDisassembly, changeTask, changeNewBox,
 * finishChangeWork, continueVersionWork, cancelChangeWork, finalizeVersionWorks.
 *
 * Стыки (не копируются): configDiff/reportRows — templates/report.ts; finishGate —
 * assembly_finish/projection.ts; сервисная заявка — shipments_service/service-linked.ts.
 */
import { engineerCapable } from '../users_object/rules.ts';
import { activeChange, hasBegun } from '../templates/read-model.ts';
import { pendingVersionDecision } from '../template-versions.ts';
import { archivedFamily } from '../templates/archive-state.ts';
import { manualRework } from '../returns/episode.ts';
import { reportRows } from '../templates/report.ts';
import { diffOf, intervention, isHeadPosition, workCaseKind } from './engine.ts';
import { activeApartment } from '../api/work-session.ts';
import { detachPlan } from './transition.ts';
import { hasWorkReason, sessionBlockers } from '../api/session-blockers.ts';
import type { SessionBlocker } from '../api/session-blockers.ts';

export { activeChange, hasBegun };

export const STATUS = Object.freeze({
  assigned: 'Назначена',
  started: 'Работы начаты',
  applied: 'Применена',
  done: 'Завершена',
  canceled: 'Отменена',
});

/** Тексты эталона дословно (changeConfigDialog / changePanel / toast). */
export const TEXT = Object.freeze({
  dialogTitle: 'Замена шаблона / разукомплектование',
  openButton: 'Заменить шаблон / разукомплектовать',
  targetLabel: 'Конфигурация',
  reasonLabel: 'Обоснование решения по квартире',
  begunNote:
    'Потребуется разукомплектовать, вернуть все связанные приборы в B2C и начать наладку заново с первого шага.',
  unbegunNote:
    'Изменения будут применены только к этой квартире; незатронутые результаты сохраняются.',
  submitBegun: 'Назначить работу / применить',
  submitUnbegun: 'Применить',
  noTarget: 'Нет доступной целевой версии',
  needTargetReason: 'Нужны конфигурация и обоснование',
  panelTitle: 'Разукомплектовать / заменить шаблон',
  updateTitle: 'Доработки по новой версии',
  updateNote:
    'Сводное задание: разница между конфигурацией квартиры и целевой версией. Промежуточные невыполненные версии не нужно проходить по очереди.',
  sealedWarn:
    'Если коробка вскрывается, прежнюю коробку и пломбу не используйте. Для повторной упаковки возьмите новую коробку; не наклеивайте пломбу поверх старой.',
  diffSummary: 'Что изменилось и что выполнить',
  reportTitle: 'Изменения и категории работ',
  reportColumns: ['Изменение', 'Тип изменения', 'Категории работ'],
  reportEmpty: 'Конфигурационных изменений нет. Дополнительные работы не требуются.',
  assignedNote:
    'Остановите поиск и текущие операции. До начала работ конфигурация не меняется; работу можно отменить.',
  start: 'Начать работу по изменению',
  cancel: 'Отменить работу до изменений',
  returnSteps: [
    'Подключите комплект и сервисный роутер, откройте рабочий Салют.',
    'Сначала отключите дочерние устройства, затем верните головные устройства из B2B в рабочий B2C-аккаунт/сервисный дом. Проверьте каждый S/N.',
    'Снимите старую маркировку с приборов и слотов; подтвердите каждый возврат ниже.',
  ],
  confirmReturn: 'Подтверждаю возврат в B2C',
  finishDisassembly: 'Разукомплектование завершено — начать с шага 1',
  appliedNote:
    'Незатронутые назначения и результаты сохранены. Выполните задания ниже и открытые шаги наладки.',
  newBox: 'Взята новая коробка; старая коробка и пломба выведены из использования',
  finishTechnical: 'Техническая часть выполнена — к упаковке',
  technicalDone:
    'Техническая часть завершена. Остались финальная упаковка и пломба после всех решений.',
  restartTask: 'Начать наладку новой конфигурации с первого шага',
  detachTask: 'Отключить/вернуть в рабочий B2C заменяемые и удаляемые приборы: ',
  extraChecksTask: 'Выполнить новые и изменённые дополнительные проверки',
  continueTitle: (v: number | string) => 'Согласовано продолжение до v' + v,
  continueNote: 'Текущее задание не меняется до безопасной точки. Промежуточная упаковка не нужна.',
  continueButton: 'Продолжить по новой версии в безопасной точке',
  continueBlocked: 'Дождитесь безопасной остановки и завершения отключений',
  history:
    'История работы сохранена. Целевая версия не менялась автоматически во время выполнения.',
  childrenFirst: 'Сначала верните дочерние приборы',
  startBlocked: 'Проверьте исполнителя и безопасную остановку',
  serviceNotConfirmed: 'Сервис ещё не подтверждён второй стороной: начать работу нельзя',
  cancelAfterStart: 'После начала изменений доступно только восстановление отдельной работой',
  serviceStarted: 'Сервис уже начат',
  tasksOpen: 'Выполните все задания доработки',
  checksOpen: 'Завершите проверки устройств и комплекта; промежуточная упаковка не требуется',
  waitDecision: 'Техническая часть готова. Ожидается решение инженера по новой версии',
  selectTemplate: 'Выберите новую версию того же шаблона',
});

const headOf = isHeadPosition;
export { diffOf, intervention };
/** proto reportHTML: строки [Изменение, Тип изменения, Категории работ]. */
export const diffRows = (diff: DiffEntry[] | null | undefined) => reportRows(diff || []);

/** Открытый сервис по квартире (зеркало заявки или наследие без работы). */
export function openService(row: Row) {
  if (
    row.workCase?.kind === 'service' &&
    !['Отозвана', 'Завершена'].includes(row.workCase.status as string)
  )
    return row.workCase;
  return row.service === true && !row.changeWork ? { kind: 'service', legacy: true } : null;
}

/** proto changeGuard. */
export function changeGuard(
  state: CabinetState,
  row: Row,
  role: Role | undefined,
  roles?: readonly Role[],
) {
  // proto allow('engineer'): роль инженера среди ролей учётной записи (roles — только от сессии).
  if (!engineerCapable({ role, roles })) return 'Нужна роль инженера';
  if (!row) return 'Нет доступа';
  if (row.resident) return 'Проект уже принят жителем — изменения запрещены';
  if (openService(row) && !activeChange(row)) return 'Сначала завершите сервис по квартире';
  if (activeChange(row)) return 'Сначала завершите текущую работу';
  if (row.returnToWork?.kind === 'manual' && row.returnToWork.status === 'Активен')
    return 'Сначала завершите ручной возврат комплекта';
  if (safePointReason(state, row)) return safePointReason(state, row);
  return '';
}

/**
 * proto changeConfigDialog(kind='replace'): все опубликованные шаблоны объекта, кроме текущего;
 * по убыванию версии (первый — выбор по умолчанию).
 */
export function replacementTargets(state: CabinetState, row: Row) {
  if (!row) return [];
  return state.templates
    .filter(
      (t) =>
        t.obj === row.obj && t.published === true && t.id !== row.tpl && !archivedFamily(state, t),
    )
    .sort((a, b) => b.version - a.version);
}

/** Вид контекста работы (как api/version-decisions caseKind). */
export const caseKind = workCaseKind;

/** proto changeActor: назначенный наладчик в безопасной точке. */
export function changeActorReason(state: CabinetState, row: Row, role: Role, actorId: string) {
  if (role !== 'tech') return 'Рабочее действие доступно только наладчику';
  if (!row || row.resident) return TEXT.startBlocked;
  // Выполнять и завершать работу по изменению без основания нельзя (снимает администратор или РП).
  if (activeChange(row) && !hasWorkReason(row.changeWork!.reason))
    return sessionBlockers.reasonRequired().message;
  if (row.needsReassignment) return 'Требует переназначения';
  if (manualRework(row) && row.returnToWork!.startedAt && row.paused) return 'Доработка на паузе';
  if (row.worker !== actorId) return 'Действие доступно только назначенному наладчику';
  if (safePointReason(state, row)) return safePointReason(state, row);
  if (state.workers && !state.workers.some((w) => w.id === actorId))
    return 'Неизвестный демоаккаунт наладчика';
  return '';
}

const sourcePosition = (work: ChangeWork, code: string) =>
  work.source?.positions?.find((p) => p.code === code);

/**
 * proto updatePlannedDetach / prepareSelectiveUpdate: привязанные позиции, которые в целевой
 * версии удалены или сменили модель/тип/родителя, и их дочерние.
 */
export function plannedDetach(row: Row, work: ChangeWork) {
  if (Array.isArray(work.pendingDetach)) return work.pendingDetach;
  return detachPlan(work.source?.positions, work.target?.positions, row.bound);
}

/** proto changePanel rows: привязанные экземпляры к возврату, головные — последними. */
export function returnRows(row: Row) {
  const work = row.changeWork;
  if (!work || work.status !== STATUS.started) return [];
  return Object.entries(row.bound || {})
    .filter(
      ([code, id]) => id && (work.kind === 'replace' || (work.pendingDetach || []).includes(code)),
    )
    .map(([code, id]) => {
      const position = sourcePosition(work, code);
      const identity = row.physicalIdentities?.[code] || row.headBindings?.[code] || {};
      return {
        code,
        deviceId: id,
        head: headOf(position),
        model: position?.model || identity.model || '',
        name: position?.name || '',
        sn: identity.sn || '',
      };
    })
    .sort((a, b) => Number(a.head) - Number(b.head));
}

/** proto confirmChangeReturn. */
export function returnReason(
  state: CabinetState,
  row: Row,
  role: Role,
  actorId: string,
  code: string,
) {
  const actor = changeActorReason(state, row, role, actorId);
  if (actor) return actor;
  const work = row.changeWork;
  if (!work || work.status !== STATUS.started) return 'Возврат доступен только после начала работ';
  if (!row.bound?.[code]) return 'Экземпляр уже возвращён или не привязан';
  if (work.kind !== 'replace' && !(work.pendingDetach || []).includes(code))
    return 'Этот прибор не входит в задание на отключение';
  const position = sourcePosition(work, code);
  if (
    headOf(position) &&
    (work.source?.positions || []).some((q) => q.parent === code && row.bound?.[q.code])
  )
    return TEXT.childrenFirst;
  return '';
}

/** Статус связанной заявки по зеркалу workCase (источник истины — state.services). */
const serviceCaseStatus = (row: Row) =>
  row.workCase?.kind === 'service' && row.workCase.workId === row.changeWork?.id
    ? row.workCase.status
    : null;

/** proto startChangeWork. */
export function startReason(state: CabinetState, row: Row, role: Role, actorId: string) {
  return startBlocker(state, row, role, actorId)?.message || '';
}

/** Почему нельзя начать работу по изменению: та же причина, но с кодом и тем, кто её снимает. */
export function startBlocker(
  state: CabinetState,
  row: Row,
  role: Role,
  actorId: string,
): SessionBlocker | null {
  const work = row?.changeWork;
  if (!work || work.status !== STATUS.assigned)
    return { ...sessionBlockers.invalidState(), message: TEXT.startBlocked };
  if (!hasWorkReason(work.reason)) return sessionBlockers.reasonRequired();
  if (manualRework(row) || row.workCase?.kind === 'service') {
    const pending = pendingVersionDecision(row, state.templates);
    if (pending) return sessionBlockers.pendingDecision(pending.version);
  }
  const actor = changeActorReason(state, row, role, actorId);
  if (actor) {
    if (actor === 'Требует переназначения') return sessionBlockers.reassignment();
    if (actor === safePointReason(state, row)) return sessionBlockers.safePoint(actor);
    return sessionBlockers.notAssignee(
      actor === 'Действие доступно только назначенному наладчику' ? TEXT.startBlocked : actor,
    );
  }
  const service = serviceCaseStatus(row);
  if (service && !['Подтверждена', 'В работе'].includes(service))
    return { ...sessionBlockers.serviceContext(), message: TEXT.serviceNotConfirmed };
  const other = activeApartment(state, actorId, row.id);
  if (other) return sessionBlockers.otherApartment(other.id, String(other.number));
  return null;
}

/** proto finishDisassembly. */
export function finishDisassemblyReason(
  state: CabinetState,
  row: Row,
  role: Role,
  actorId: string,
) {
  const actor = changeActorReason(state, row, role, actorId);
  if (actor) return actor;
  const work = row.changeWork;
  if (work?.kind !== 'replace' || work.status !== STATUS.started)
    return 'Разукомплектование ещё не начато';
  if (Object.values(row.bound || {}).some(Boolean))
    return 'Сначала подтвердите возврат всех приборов';
  return '';
}

/** proto cancelChangeWork. */
export function cancelReason(row: Row, role: Role | undefined, roles?: readonly Role[]) {
  const work = row?.changeWork;
  if (
    !engineerCapable({ role, roles }) ||
    !row ||
    row.resident ||
    work?.status !== STATUS.assigned ||
    work.physicalStarted
  )
    return TEXT.cancelAfterStart;
  if (serviceCaseStatus(row) === 'В работе' && work.createdService) return TEXT.serviceStarted;
  return '';
}

/** proto changeTask / changeNewBox. */
export function taskReason(state: CabinetState, row: Row, role: Role, actorId: string) {
  const actor = changeActorReason(state, row, role, actorId);
  if (actor) return actor;
  return row.changeWork?.status === STATUS.applied ? '' : 'Задания доступны после применения';
}

/**
 * proto finishChangeWork. gate — finishGate(...).gate из assembly_finish (positionsComplete,
 * extras, finalReady). Без gate закрыть нельзя (fail closed).
 */
/** Признаки готовности из finishGate(...).gate. */
export type TechnicalGate = Pick<PackingGate, 'positionsComplete' | 'extras' | 'finalReady'>;

export function finishTechnicalReason(
  state: CabinetState,
  row: Row,
  role: Role,
  actorId: string,
  gate: TechnicalGate | null = null,
) {
  const task = taskReason(state, row, role, actorId);
  if (task) return task;
  // taskReason пуст только при применённой работе.
  const work = row.changeWork!;
  if (work.technicalComplete) return 'Техническая часть уже завершена';
  if (!(work.tasks || []).every((_, i) => work.checks?.[i])) return TEXT.tasksOpen;
  if (!gate || !gate.positionsComplete || gate.extras || !gate.finalReady) return TEXT.checksOpen;
  return '';
}

/** proto continueVersionWork. */
export function continueReason(state: CabinetState, row: Row, role: Role, actorId: string) {
  const actor = changeActorReason(state, row, role, actorId);
  const work = row?.changeWork;
  if (actor || work?.status !== STATUS.applied || !work.nextTarget) return TEXT.continueBlocked;
  return '';
}

/**
 * Блокирует ли работа обычные этапы мастера (proto canWork/flowBlockers): до применения
 * изменения наладка не ведётся; после «Применена» — шаги мастера по новой конфигурации.
 */
export function changeWorkBlocksAssembly(row: Row) {
  if (!activeChange(row)) return false;
  return row.changeWork!.status !== STATUS.applied;
}

/** Точка входа в мастер после применения (proto flowState(a).view). */
export function changeWorkAssemblyEntry(row: Row) {
  const work = activeChange(row) ? row.changeWork : null;
  if (!work || work.status !== STATUS.applied) return null;
  return row.assemblyStart ? row.phase || 'heads' : 'preparation';
}

/**
 * Проекция экрана исполнения. targets — список с сервера (registry.templates содержит только
 * последние версии семейств, а диалогу нужны все опубликованные). Ничего не изменяет.
 */
export function changeWorkView(
  state: CabinetState,
  row: Row,
  {
    role,
    roles,
    actorId,
    gate = null,
    engineer,
    tech,
  }: {
    role?: Role;
    roles?: readonly Role[];
    actorId?: string;
    gate?: TechnicalGate | null;
    engineer?: boolean;
    tech?: boolean;
  } = {},
) {
  const action = (reason: string) => ({ available: !reason, reason: reason || '' });
  const work = row?.changeWork || null;
  // Клиент передаёт права из серверных capabilities (template / commission), а не основную роль;
  // без флагов — по ролям учётной записи (сервер).
  const isEngineer = engineer ?? engineerCapable({ role, roles });
  const isTech = tech ?? role === 'tech';
  const guardRole = isEngineer ? 'engineer' : role;
  // Без роли правила ниже отказывают (role !== 'tech').
  const techRole = (isTech ? 'tech' : role) as Role;
  // Без исполнителя правила ниже отказывают (row.worker !== actorId).
  const actor = actorId as string;
  const guard = row ? changeGuard(state, row, guardRole) : 'Нет доступа';
  const view: {
    assign: {
      available: boolean;
      reason: string;
      visible: boolean;
      begun: boolean;
      kind: string | null;
    };
    work: Record<string, unknown> | null;
  } = {
    assign: {
      ...action(guard),
      visible: isEngineer && Boolean(row) && !row.resident,
      begun: Boolean(row && hasBegun(row)),
      kind: row ? caseKind(row) : null,
    },
    work: null,
  };
  if (!work) return view;
  const active = activeChange(row);
  const rows = returnRows(row);
  view.work = {
    id: work.id,
    kind: work.kind,
    status: work.status,
    active,
    title: work.kind === 'replace' ? TEXT.panelTitle : TEXT.updateTitle,
    summary:
      'v' +
      work.source.version +
      ' → ' +
      work.target.name +
      ' v' +
      work.target.version +
      ' · ' +
      work.status,
    reason: work.reason || '',
    wasSealed: Boolean(work.wasSealed) && active,
    diff: diffRows(work.diff),
    start: {
      ...action(startReason(state, row, techRole, actor)),
      blocker: startBlocker(state, row, techRole, actor),
      visible: isTech,
    },
    cancel: { ...action(cancelReason(row, guardRole)), visible: isEngineer },
    returns: rows.map((item) => ({
      ...item,
      ...action(returnReason(state, row, techRole, actor, item.code)),
    })),
    returned: Object.entries(work.returned || {}).map(([code, item]) => ({ code, ...item })),
    finishDisassembly: {
      ...action(finishDisassemblyReason(state, row, techRole, actor)),
      visible: work.kind === 'replace' && work.status === STATUS.started && !rows.length,
    },
    tasks: (work.tasks || []).map((text, i) => ({ text, done: Boolean(work.checks?.[i]) })),
    taskEdit: action(taskReason(state, row, techRole, actor)),
    newBox: work.wasSealed ? Boolean(work.newBox) : null,
    finishTechnical: action(finishTechnicalReason(state, row, techRole, actor, gate)),
    technicalComplete: Boolean(work.technicalComplete),
    continuation: work.nextTarget
      ? {
          version: work.nextTarget.template.version,
          ...action(continueReason(state, row, techRole, actor)),
        }
      : null,
    assemblyEntry: changeWorkAssemblyEntry(row),
  };
  return view;
}
