import type { CabinetState, Position, Row, Session, Template } from '../types/domain.ts';
import type {
  ApartmentWorkspace,
  WorkspaceAccess,
  WorkspaceStage,
  WorkspaceStageKey,
} from './types/assembly-workspace.ts';
import { configuration, activeChange } from '../template-versions.ts';
import { assemblyStages, assemblyStage } from '../assembly-route.ts';
import { cardState, workspacePositions } from '../archive/ready-record.ts';
import { archiveProjection } from '../archive/projection.ts';
import { canWork } from '../assembly_finish/methods.ts';
import { finishGate, finishFlowAdapterFrom } from '../assembly_finish/projection.ts';
import { objectTechnicians } from './object-technicians.ts';
import { selfAssignmentReason } from './self-assignment.ts';
import { assemblyStartReason } from './assembly-start.ts';
import {
  activeApartment,
  headIdentityState,
  resumeBlocker,
  serviceResumeBlocker,
  workSessionReason,
} from './work-session.ts';
import { headMarkingState } from './head-marking.ts';
import { headBindingView } from './head-binding.ts';
import { headStageState } from './head-stage.ts';
import { deviceCheckView, deviceStageView } from './device-checks.ts';
import { channelShort, deviceModel } from './device-models.ts';
import {
  devicePairingReason,
  finishFlowAdapter,
  headReady,
  pairingSession,
  devicePositions,
} from './device-pairing.ts';
import { headControls, finishControls, deviceControls } from './workspace-controls.ts';
import { serviceAssemblyContext } from './service-assembly.ts';
import { canEditApartmentParams } from '../registry/apartment-params.ts';
import { canDeleteApartment } from '../registry/apartment-delete.ts';
import { side, workerAssignCapable } from '../users_object/rules.ts';
import { RETURN_ROLES, returnMode, returnNotice } from '../returns/return-to-work.ts';
import { startBlocker } from '../change_work/rules.ts';
import { hasWorkReason, sessionBlockers } from './session-blockers.ts';
import type { SessionBlocker } from './session-blockers.ts';
import { replaceBlocker, replaceDependents } from './device-replace.ts';

/** Признаки обеих веток deviceCheckView, которые читает карточка. */
interface DeviceCheckFlags {
  enabled?: boolean;
  functional?: boolean;
  canVerify?: boolean;
  canCommand?: boolean;
  channels?: Array<{
    index: number | string;
    canCommand?: boolean;
    canCheckCommands?: boolean;
    canCheckEvent?: boolean;
    canFail?: boolean;
    canRetry?: boolean;
  }>;
}

const flow = finishFlowAdapterFrom(finishFlowAdapter);
const policy = <A extends string>(): WorkspaceAccess<A> => ({ allowedActions: [], blockers: {} });
const permit = <A extends string>(target: WorkspaceAccess<A>, action: A, reason = '') => {
  if (reason) target.blockers[action] = reason;
  else target.allowedActions.push(action);
};
const stages = () =>
  Object.fromEntries(
    assemblyStages.map(({ key }) => [key, { ...policy(), complete: false }]),
  ) as unknown as ApartmentWorkspace['stages'];

// Доступ к объекту и конкретной квартире проверяет вызывающий серверный метод.
// Никакие actorId, роль, права или привязки из тела команды здесь не используются.
/**
 * Название группы устройств шаблона для узла наладки: ключ канала '{code}~{index}' или '{code}'.
 * Наладчик видит группу только папкой в структуре; назначение экземпляров не меняется.
 */
function groupNames(t: { groups?: Array<{ name: string; members: string[] }> } | null | undefined) {
  const byKey = new Map<string, string>();
  for (const g of t?.groups || []) for (const key of g.members) byKey.set(key, g.name);
  return (code: string, channel?: unknown) =>
    byKey.get(channel ? code + '~' + channel : code) || '';
}

export function assemblyWorkspace(
  state: CabinetState,
  row: Row,
  session: Pick<Session, 'actorId' | 'role'>,
): ApartmentWorkspace {
  const dto = buildWorkspace(state, row, session);
  const view = viewRow(row, dto.source);
  // Плашка блокировки уже называет причину и того, кто её снимает: заметка о доступе
  // («назначена другому наладчику», «приостановлена») её не дублирует.
  if (dto.resumeBlocker) dto.accessNote = '';
  // Карточка всегда целиком: если команд у зрителя нет (не исполнитель, пауза,
  // сервис, этап ещё не открыт), этапы всё равно показывают своё состояние только для чтения.
  if (
    !dto.finishControls &&
    !dto.headControls.length &&
    !dto.deviceControls.length &&
    dto.positions.length
  )
    readOnlyControls(state, view, dto, view.worker || session.actorId);
  dto.card = workspaceCard(state, row, view, dto);
  return dto;
}

/**
 * Р-05: строка, по которой строится карточка. Опломбированный, отгруженный и переданный
 * жителю комплект (вне сервиса) – из снимка готовности; живой и 'missing' – из самой строки.
 */
function viewRow(row: Row, source: ApartmentWorkspace['source']): Row {
  const card = row.readySnapshot?.card;
  if (source === 'snapshot' && card) return { ...row, ...structuredClone(card) } as Row;
  // Сервис К12/К13 (Р-131): упаковка не повторяется – этап показывает прежние отметки из снимка.
  if (row.workCase?.kind === 'service' && !row.packing && card?.packing)
    return { ...row, packing: structuredClone(card.packing) } as Row;
  return row;
}

/**
 * Состояние шагов для той же карточки (Р-05): отметки, исполнители (ФИО) и время. Ссылки на
 * бинарь фото – только у фото, которые разрешены этому зрителю (dto.photos).
 */
function workspaceCard(
  state: CabinetState,
  row: Row,
  view: Row,
  dto: ApartmentWorkspace,
): ApartmentWorkspace['card'] {
  const card = cardState(view);
  const photos = card.packing?.photos as Record<string, unknown> | undefined;
  for (const photo of dto.photos) {
    const live = row.packing?.photos;
    const item = photo.kind === 'devices' ? live?.devices?.[photo.code] : live?.[photo.kind];
    const target = (
      photo.kind === 'devices'
        ? (photos?.devices as Record<string, unknown> | undefined)?.[photo.code]
        : photos?.[photo.kind]
    ) as { ref?: unknown; uploadedAt?: unknown } | undefined;
    if (item?.ref && target && target.uploadedAt === item.uploadedAt) target.ref = item.ref;
  }
  const text = JSON.stringify(card);
  const people = [...(state.people || []), ...(state.workers || [])]
    .filter((p, i, all) => p?.id && all.findIndex((q) => q?.id === p.id) === i)
    .filter((p) => text.includes(JSON.stringify(p.id)))
    .map((p) => ({ id: p.id, name: p.name }));
  return { row: card, people };
}

/** Состояние этапов глазами назначенного наладчика: только признаки, без разрешений. */
function readOnlyControls(state: CabinetState, row: Row, dto: ApartmentWorkspace, viewer: string) {
  const heads = headStageState(state, row, viewer);
  const specs = devicePositions(row, state.templates);
  dto.finishControls = finishControls(row, finishGate(state, row, viewer, flow));
  for (const p of dto.positions) {
    if (p.head) {
      const id = headIdentityState(state, row, viewer, p.code),
        mark = headMarkingState(state, row, viewer, p.code);
      dto.headControls.push(headControls(p, id, mark, heads.checks));
      continue;
    }
    const spec = specs.find((entry) => entry.code === p.code);
    if (spec)
      dto.deviceControls.push(
        deviceControls(deviceCheckView(state, row, viewer, spec, { client: false })),
      );
  }
}

/**
 * Плашка карточки: одна блокировка на контекст — работа по изменению (начать), сервис
 * (продолжить) или обычная сборка. action: «start» — работа по изменению ещё не начата
 * («Начать нельзя»), «resume» — возобновление паузы («Продолжить нельзя»).
 */
function cardBlocker(
  state: CabinetState,
  row: Row,
  session: Pick<Session, 'actorId' | 'role'>,
  { frozen, service }: { frozen: boolean; service: boolean },
): { blocker: SessionBlocker | null; action: 'start' | 'resume' | null } {
  const none = { blocker: null, action: null };
  const out = (blocker: SessionBlocker | null, action: 'start' | 'resume') =>
    blocker ? { blocker, action } : none;
  if (row.resident || ['dev', 'manager'].includes(session.role)) return none;
  if (activeChange(row)) {
    const start = row.changeWork.status === 'Назначена';
    if (!hasWorkReason(row.changeWork.reason))
      return out(sessionBlockers.reasonRequired(), start ? 'start' : 'resume');
    if (start)
      return out(
        row.worker
          ? startBlocker(state, row, 'tech', row.worker)
          : sessionBlockers.notAssignee('Наладчик не назначен'),
        'start',
      );
  }
  if (frozen) return none;
  return out(
    service ? serviceResumeBlocker(state, row, session) : resumeBlocker(state, row, session),
    'resume',
  );
}

/** Основание работы по изменению для шапки карточки (кто, когда, что менять). */
function workBasis(state: CabinetState, row: Row): ApartmentWorkspace['workBasis'] {
  const out: ApartmentWorkspace['workBasis'] = [];
  const work = activeChange(row) ? row.changeWork : null;
  if (work)
    out.push({
      kind: 'change',
      id: work.id,
      title: 'Обновление версии шаблона',
      reason: work.reason?.trim() || '',
      author:
        state.people.find((p) => p.id === work.by)?.name ||
        (typeof work.actorName === 'string' && work.actorName) ||
        'Инженер',
      at: work.createdAt || '',
    });
  return out;
}

function buildWorkspace(
  state: CabinetState,
  row: Row,
  session: Pick<Session, 'actorId' | 'role'>,
): ApartmentWorkspace {
  const { actorId, role } = session;
  const person = state.people.find((p) => p.id === actorId);
  const archive = archiveProjection(state, row, session);
  const service = Boolean(serviceAssemblyContext(state, row, row.worker));
  const frozen = row.resident || (!service && (row.sealed || row.shipped));
  const saved = archive.ready;
  const template = configuration(row, state.templates);
  const byStage = stages();
  const access = policy<ApartmentWorkspace['allowedActions'][number]>();
  const dto: ApartmentWorkspace = {
    objectId: row.obj,
    rowId: row.id,
    actorId,
    role,
    revision: state.revision,
    source: frozen ? (saved ? 'snapshot' : 'missing') : 'live',
    hasComposition: Boolean((frozen && saved ? saved : template)?.positions?.length),
    template: frozen ? saved?.template || '' : template?.name || '',
    version: String(frozen ? saved?.version || '' : (template?.version ?? row.version ?? '')),
    worker: frozen
      ? saved?.worker || ''
      : state.people.find((p) => p.id === row.worker)?.name || '',
    externalId:
      person?.roles.some((r) => ['engineer', 'admin'].includes(r)) &&
      !person.roles.some((r) => ['dev', 'manager'].includes(r))
        ? String(row.externalId || '')
        : '',
    current: 'preparation',
    stages: byStage,
    ...access,
    positions: [],
    // «Вернуть в работу»: К5 до отгрузки (Р-130) и К9 – сервис (Р-131); администратор, РП
    // интегратора, инженер.
    returnPanel:
      Boolean(returnMode(state, row)) &&
      Boolean(
        person?.active &&
          side(person) === 'integrator' &&
          person.roles.some((r) => RETURN_ROLES.includes(r)),
      ),
    pauseOther: null,
    ...(() => {
      const card = cardBlocker(state, row, session, { frozen: Boolean(frozen), service });
      return { resumeBlocker: card.blocker, resumeBlockerAction: card.action };
    })(),
    handoff: row.resident
      ? { receivedAt: archive.receivedAt || null, responsible: archive.responsible || '' }
      : null,
    // Уведомление о возврате – только назначенному наладчику (ответ по Р-130/Р-131).
    returnNotice: role === 'tech' && actorId === row.worker ? returnNotice(row) : null,
    workBasis: row.resident || ['dev', 'manager'].includes(role) ? [] : workBasis(state, row),
    photos: [],
    accessNote: '',
    nodes: [],
    headControls: [],
    deviceControls: [],
    finishControls: null,
    card: { row: {}, people: [] },
  };
  if (
    canEditApartmentParams(row, {
      roles: person?.roles || [],
      objectId: row.obj,
      services: state.services,
    })
  )
    permit(access, 'editParameters');
  // Р-03: удалить квартиру может инженер, только в К1 и К2; в архивном объекте (Р-04) – нет.
  if (
    state.objects?.find((item) => item.id === row.obj)?.archived !== true &&
    canDeleteApartment(row, {
      roles: person?.roles || [],
      objectId: row.obj,
      services: state.services,
    })
  )
    permit(access, 'deleteApartment');
  if (frozen) {
    if (!saved) return dto;
    dto.current = 'packing';
    for (const stage of Object.values(byStage)) stage.complete = true;
    dto.positions = saved.positions.map((p) => {
      // Старый документ может содержать S/N, даже если его ещё не дублировали в позиции.
      const doc = saved.document?.codes?.rows.find((r) => r[0] === p.code);
      const serial = p.sn || doc?.[4] || '';
      return {
        ...p,
        sn: /^[-–—]$/.test(serial.trim()) ? '' : serial,
        mac: p.mac || '',
        ...policy(),
        replace: null,
      };
    });
    // Группы – из снимка готовности (та же версия, что и сохранённый состав). Снимок без
    // поля groups (записан до него): текущая конфигурация, только если её версия совпадает.
    const readyGroups = row.readySnapshot!.groups;
    const groupName = groupNames(
      Array.isArray(readyGroups)
        ? { groups: readyGroups }
        : template && String(template.version) === String(saved.version)
          ? template
          : null,
    );
    dto.nodes = dto.positions.flatMap((p) =>
      (p.channels.length ? p.channels : [null]).map((c) => ({
        code: p.code,
        channel: c?.index || '',
        name: c?.name || p.name,
        room: c?.room || p.room,
        label: c ? 'Канал ' + c.index : p.head ? 'Головное устройство' : 'Устройство',
        type: p.head ? 'Головное устройство' : c ? 'Канал ' + c.index : 'Устройство',
        bound: true,
        done: true,
        group: groupName(p.code, c?.index),
      })),
    );
    if (saved.document) permit(byStage.packing, 'downloadKit');
    if (saved.seal) permit(byStage.packing, 'downloadSeal');
    if (
      !row.resident &&
      row.sealed &&
      row.packing?.done?.at === saved.at &&
      canWork(state, row, actorId, role) &&
      (row.workCase?.workerId || row.worker) === actorId
    )
      dto.photos = (row.readySnapshot!.facts?.photos || []).filter((photo) => {
        // Условие выше требует row.packing.done.
        const items = row.packing!.photos;
        const item = photo.kind === 'devices' ? items?.devices?.[photo.code] : items?.[photo.kind];
        return item?.ref && item.uploadedAt === photo.uploadedAt;
      });
    return dto;
  }
  const definition = template || ({} as Template);
  const groupName = groupNames(definition);
  // «Заменить устройство»: у каждой привязанной позиции — привязанные подчинённые (у головного они
  // блокируют замену, Р-132) и причина недоступности для этого зрителя.
  dto.positions = workspacePositions(row, definition).map((p) => ({
    ...p,
    ...policy(),
    replace: row.bound?.[p.code]
      ? {
          dependents: p.head ? replaceDependents(state, row, p.code) : [],
          blocker: replaceBlocker(state, row, session, { head: p.head, code: p.code }),
        }
      : null,
  }));
  const positionByCode = new Map((definition.positions || []).map((p) => [p.code, p]));
  dto.nodes = deviceStageView(state, row).logical.map((n) => ({
    code: n.code,
    channel: n.channel == null ? '' : String(n.channel),
    name: n.name || n.code,
    room: n.roomName || '',
    label: n.label || (n.head ? 'Головное устройство' : 'Устройство'),
    type: n.head
      ? 'Головное устройство'
      : n.channel
        ? channelShort(positionByCode.get(n.code) as Position, n.channel)
        : deviceModel(positionByCode.get(n.code)?.model as string).typeName || 'Устройство',
    bound: Boolean(n.bound),
    done: Boolean(n.done),
    group: groupName(n.code, n.channel),
  }));
  const activeStage = service
    ? row.phase || 'devices'
    : assemblyStage(row) ||
      (row.started && !row.phase && !row.workCase && Object.keys(row.headBindings || {}).length
        ? 'heads'
        : null);
  dto.current = (
    Object.hasOwn(byStage, activeStage as string) ? activeStage : 'preparation'
  ) as WorkspaceStageKey;
  const g = finishGate(state, row, actorId, flow);
  for (const [k, v] of Object.entries(g.gate.stepsDone)) {
    const stage = (byStage as Record<string, WorkspaceStage | undefined>)[
      k === 'prep' ? 'preparation' : k
    ];
    if (stage) stage.complete = Boolean(v);
  }
  if (!canWork(state, row, actorId, role)) return dto;
  if (role === 'tech' && !workerAssignCapable({ roles: person!.roles }) && !row.worker && !service)
    permit(
      byStage.preparation,
      'takeAvailableApartment',
      selfAssignmentReason(row, state.templates, actorId, objectTechnicians(state, row.obj)),
    );
  if (row.worker !== actorId) {
    if (row.worker)
      dto.accessNote =
        'Квартира назначена другому наладчику: ' +
        dto.worker +
        '. Начать или продолжить наладку может только назначенный исполнитель.';
    return dto;
  }
  if (row.needsReassignment) dto.accessNote = 'Требует переназначения';
  else if (row.paused) dto.accessNote = 'Работа приостановлена.';
  if (row.started && !row.shipped && !row.sealed) {
    const action = row.paused ? 'resume' : 'pause';
    permit(access, action, workSessionReason(state, row, actorId, action));
  }
  if (!row.started && !service) {
    permit(byStage.preparation, 'startAssembly', assemblyStartReason(state, row, actorId));
    const occupied = activeApartment(state, actorId, row.id);
    if (occupied?.obj === row.obj && !workSessionReason(state, occupied, actorId, 'pause'))
      dto.pauseOther = { rowId: occupied.id, number: String(occupied.number) };
  }
  if (!activeStage || row.needsReassignment) return dto;
  const heads = headStageState(state, row, actorId);
  if (!heads.reason && heads.checks.some((c) => !c.reason))
    permit(byStage.heads, 'recordHeadCheck');
  const reason = devicePairingReason(state, row, actorId);
  permit(byStage.devices, 'deviceWork', reason);
  const search = pairingSession(state, row);
  if (row.pairingExtras?.length) permit(byStage.devices, 'removeExtraDevice', reason);
  const specs = devicePositions(row, state.templates);
  dto.finishControls = finishControls(row, g);
  for (const p of dto.positions) {
    if (p.head) {
      // Ветка отказа содержит только reason: binding и returnReason читаются как undefined.
      const bind = headBindingView(state, row, actorId, p.code) as {
        binding?: unknown;
        reason: string;
        returnReason?: string;
      };
      const id = headIdentityState(state, row, actorId, p.code),
        mark = headMarkingState(state, row, actorId, p.code);
      dto.headControls.push(headControls(p, id, mark, heads.checks));
      if (!bind.binding) permit(p, 'bindHead', bind.reason);
      else {
        permit(p, 'returnHeadDevice', p.replace?.blocker?.message || bind.returnReason);
        if (!id.verified) permit(p, 'confirmHeadIdentity', id.reason);
        permit(p, 'printHeadLabels', mark.reason);
        if (!mark.marked) permit(p, 'confirmHeadMarking', mark.reason);
      }
    } else {
      const spec = specs.find((entry) => entry.code === p.code);
      const here = search?.active && search.rowId === row.id && search.head === p.parent;
      if (here) permit(p, 'stopDevicePairing');
      const bound = Boolean(row.bound?.[p.code]);
      if (!bound)
        permit(
          p,
          'startDevicePairing',
          reason ||
            (here
              ? 'Поиск уже запущен'
              : !headReady(row, p.parent)
                ? 'Сначала привяжите ' + p.parent
                : ''),
        );
      else
        permit(
          p,
          'rejectPairedDevice',
          p.replace?.blocker?.message || devicePairingReason(state, row, actorId, { reset: true }),
        );
      if (!spec) continue;
      // Одноканальная и многоканальная ветки различаются набором признаков; отсутствующие —
      // undefined, как в исходном коде.
      const check = deviceCheckView(state, row, actorId, spec, { client: false }) as ReturnType<
        typeof deviceCheckView
      > &
        DeviceCheckFlags;
      dto.deviceControls.push(deviceControls(check));
      if (reason || !bound) continue;
      if (check.settings.canApply) permit(p, 'applyDeviceSettings');
      if (check.labels.canPrint) permit(p, 'recordDeviceLabelPrint');
      if (
        check.labels.canPrinted ||
        check.labels.canStick ||
        check.canVerify ||
        (check.enabled && check.functional) ||
        check.channels?.some((c) => c.canCheckEvent || c.canCheckCommands)
      )
        permit(p, 'setDeviceCheck');
      if (check.canCommand || check.channels?.some((c) => c.canCommand))
        permit(p, 'sendDeviceCommand');
      if (check.channels?.some((c) => c.canFail)) permit(p, 'recordChannelFailure');
      if (check.channels?.some((c) => c.canRetry)) permit(p, 'retryChannel');
    }
  }
  permit(
    byStage.tests,
    'checkKit',
    g.testsActive ? '' : g.reason || 'Этап проверки сейчас недоступен',
  );
  if (g.gate.canRepeatTests) permit(byStage.tests, 'repeatFinalChecks');
  permit(
    byStage.packing,
    'packKit',
    g.gate.active ? '' : g.gate.packingVersionWait || g.reason || 'Этап упаковки сейчас недоступен',
  );
  return dto;
}
