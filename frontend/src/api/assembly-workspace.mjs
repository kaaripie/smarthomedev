import { configuration } from '../template-versions.mjs';
import { assemblyStages, assemblyStage } from '../assembly-route.mjs';
import { workspacePositions } from '../archive/ready-record.mjs';
import { archiveProjection } from '../archive/projection.mjs';
import { workspaceFacts } from '../assembly_finish/workspace-facts.mjs';
import { canWork } from '../assembly_finish/methods.mjs';
import { finishGate, finishFlowAdapterFrom } from '../assembly_finish/projection.mjs';
import { objectTechnicians } from './object-technicians.mjs';
import { selfAssignmentReason } from './self-assignment.mjs';
import { assemblyStartReason } from './assembly-start.mjs';
import { activeApartment, workSessionReason, headIdentityState } from './work-session.mjs';
import { headMarkingState } from './head-marking.mjs';
import { headBindingView } from './head-binding.mjs';
import { headStageState } from './head-stage.mjs';
import { deviceCheckView, deviceStageView } from './device-checks.mjs';
import { channelShort, deviceModel } from './device-models.mjs';
import {
  devicePairingReason,
  finishFlowAdapter,
  headReady,
  pairingSession,
  devicePositions,
} from './device-pairing.mjs';
import { headControls, finishControls, deviceControls } from './workspace-controls.mjs';
import { serviceAssemblyContext } from './service-assembly.mjs';
import { canEditApartmentParams } from '../registry/apartment-params.mjs';
import { workerAssignCapable } from '../users_object/rules.mjs';
import { returnEligible } from '../returns/manual-return.mjs';
import { packingProof } from '../returns/packing-proof.mjs';

const flow = finishFlowAdapterFrom(finishFlowAdapter);
const policy = () => ({ allowedActions: [], blockers: {} });
const permit = (target, action, reason = '') => {
  if (reason) target.blockers[action] = reason;
  else target.allowedActions.push(action);
};
const stages = () =>
  Object.fromEntries(assemblyStages.map(({ key }) => [key, { ...policy(), complete: false }]));

// Доступ к объекту и конкретной квартире проверяет вызывающий серверный метод.
// Никакие actorId, роль, права или привязки из тела команды здесь не используются.
export function assemblyWorkspace(state, row, session, { previous = false } = {}) {
  const { actorId, role } = session;
  const person = state.people.find((p) => p.id === actorId);
  const archive = archiveProjection(state, row, session);
  const service = Boolean(serviceAssemblyContext(state, row, row.worker));
  const frozen = previous || row.resident || (!service && (row.sealed || row.shipped));
  const saved = archive.ready;
  const template = configuration(row, state.templates);
  const byStage = stages();
  const access = policy();
  const dto = {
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
    checks: [],
    packing: [],
    events: frozen ? archive.events : [],
    history: frozen ? saved?.productionHistory || [] : [],
    responsible: frozen ? archive.responsible || '' : '',
    returnPanel:
      !previous &&
      !row.resident &&
      !row.shipped &&
      !['dev', 'manager'].includes(role) &&
      (row.returnToWork?.status === 'Активен' ||
        returnEligible(state, row, person, (s, r) => packingProof(s, r, flow))),
    pauseOther: null,
    photos: [],
    accessNote: '',
    nodes: [],
    headControls: [],
    deviceControls: [],
    finishControls: null,
  };
  if (
    !previous &&
    canEditApartmentParams(row, {
      roles: person?.roles || [],
      objectId: row.obj,
      services: state.services,
    })
  )
    permit(access, 'editParameters');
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
      };
    });
    dto.checks = (row.readySnapshot.facts?.checks || []).map((c) => ({
      ...c,
      recipe: c.recipe || null,
    }));
    dto.packing = row.readySnapshot.facts?.packing || [];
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
      })),
    );
    if (saved.document) permit(byStage.packing, 'downloadKit');
    if (saved.seal) permit(byStage.packing, 'downloadSeal');
    if (
      !previous &&
      !row.resident &&
      row.sealed &&
      row.packing?.done?.at === saved.at &&
      canWork(state, row, actorId, role) &&
      (row.workCase?.workerId || row.worker) === actorId
    )
      dto.photos = (row.readySnapshot.facts?.photos || []).filter((photo) => {
        const items = row.packing.photos;
        const item = photo.kind === 'devices' ? items?.devices?.[photo.code] : items?.[photo.kind];
        return item?.ref && item.uploadedAt === photo.uploadedAt;
      });
    return dto;
  }
  const definition = template || {};
  const facts = workspaceFacts(state, row);
  dto.checks = facts.checks;
  dto.packing = facts.packing;
  dto.positions = workspacePositions(row, definition).map((p) => ({ ...p, ...policy() }));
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
        ? channelShort(positionByCode.get(n.code), n.channel)
        : deviceModel(positionByCode.get(n.code)?.model).typeName || 'Устройство',
    bound: Boolean(n.bound),
    done: Boolean(n.done),
  }));
  const activeStage = service
    ? row.phase || 'devices'
    : assemblyStage(row) ||
      (row.started && !row.phase && !row.workCase && Object.keys(row.headBindings || {}).length
        ? 'heads'
        : null);
  dto.current = Object.hasOwn(byStage, activeStage) ? activeStage : 'preparation';
  const g = finishGate(state, row, actorId, flow);
  for (const [k, v] of Object.entries(g.gate.stepsDone)) {
    const stage = byStage[k === 'prep' ? 'preparation' : k];
    if (stage) stage.complete = Boolean(v);
  }
  if (!canWork(state, row, actorId, role)) return dto;
  if (role === 'tech' && !workerAssignCapable({ roles: person.roles }) && !row.worker && !service)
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
      const bind = headBindingView(state, row, actorId, p.code);
      const id = headIdentityState(state, row, actorId, p.code),
        mark = headMarkingState(state, row, actorId, p.code);
      dto.headControls.push(headControls(p, id, mark, heads.checks));
      if (!bind.binding) permit(p, 'bindHead', bind.reason);
      else {
        permit(p, 'returnHeadDevice', bind.returnReason);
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
        permit(p, 'rejectPairedDevice', devicePairingReason(state, row, actorId, { reset: true }));
      if (!spec) continue;
      const check = deviceCheckView(state, row, actorId, spec, { client: false });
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
