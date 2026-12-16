import type { ApartmentWorkspace, ApartmentWorkspaceRequest } from './types/assembly-workspace.ts';

type Test = (v: unknown) => boolean;
type Fields = Record<string, Test>;

const string: Test = (v) => typeof v === 'string';
const bool: Test = (v) => typeof v === 'boolean';
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const array =
  (test: Test): Test =>
  (v) =>
    Array.isArray(v) && v.every(test);
const shape =
  (fields: Fields): Test =>
  (v) =>
    object(v) &&
    Object.keys(v).length === Object.keys(fields).length &&
    Object.entries(fields).every(([key, test]) => Object.hasOwn(v, key) && test(v[key]));
const stageKeys = ['preparation', 'heads', 'devices', 'tests', 'packing'];
const stageKey: Test = (v) => stageKeys.includes(v as string);
const device: Test = (v) => v === null || shape({ name: string, room: string })(v);
const recipe: Test = (v) =>
  v === null ||
  shape({
    issuesText: string,
    orBetweenBlocks: bool,
    nonDevice: array(shape({ label: string, value: string })),
    groups: array(array(shape({ device, event: string }))),
    actions: array(shape({ target: device, detail: string })),
  })(v);
const access = (names: string[]): Fields => ({
  allowedActions: (v) =>
    Array.isArray(v) && new Set(v).size === v.length && v.every((k) => names.includes(k)),
  blockers: (v) =>
    object(v) &&
    Object.entries(v).every(([k, text]) => names.includes(k) && string(text) && !!text),
});
const rowAccess = ['editParameters', 'deleteApartment', 'pause', 'resume'];
// Действия квартиры, а не этапов: допустимы и в карточке без живого состава (К1 без шаблона).
const recordActions = ['editParameters', 'deleteApartment'];
const blockerCodes = [
  'UNKNOWN_ACTOR',
  'NOT_FOUND',
  'REASSIGNMENT_REQUIRED',
  'NOT_ASSIGNEE',
  'UNKNOWN_ACTION',
  'SERVICE_CONTEXT',
  'KIT_FINISHED',
  'CHANGE_CONTEXT',
  'NOT_STARTED',
  'INVALID_STATE',
  'SAFE_POINT',
  'ALREADY_PAUSED',
  'NOT_PAUSED',
  'NO_PUBLISHED_TEMPLATE',
  'TEMPLATE_DECISION_REQUIRED',
  'OTHER_ACTIVE_APARTMENT',
  'WORK_REASON_REQUIRED',
  'WORK_PAUSED',
  'SHIPPED_NO_SERVICE',
  'RESIDENT',
  'REPLACE_UNAVAILABLE',
  'HEAD_HAS_DEPENDENTS',
];
const roleNames = ['engineer', 'rp', 'admin', 'tech', 'dev', 'manager'];
const resolverAction: Test = (v) =>
  v === null ||
  shape({ kind: (k) => k === 'assignWorker' })(v) ||
  shape({ kind: (k) => k === 'templateDecision', version: Number.isSafeInteger })(v) ||
  shape({ kind: (k) => k === 'openApartment', rowId: string, number: string })(v);
const blocker = shape({
  code: (v) => blockerCodes.includes(v as string),
  message: (v) => string(v) && !!v,
  resolver: shape({
    roles: (v) => Array.isArray(v) && v.every((r) => roleNames.includes(r)),
    label: (v) => string(v) && !!v,
    action: resolverAction,
  }),
});
const positionAccess = [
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
];
const stageAccess: Record<string, string[]> = {
  preparation: ['takeAvailableApartment', 'startAssembly'],
  heads: ['recordHeadCheck'],
  devices: ['deviceWork', 'removeExtraDevice'],
  tests: ['checkKit', 'repeatFinalChecks'],
  packing: ['packKit', 'downloadKit', 'downloadSeal'],
};
const envelope = shape({
  photos: array(
    shape({
      kind: (v) => ['devices', 'box', 'sealed'].includes(v as string),
      code: string,
      uploadedAt: string,
    }),
  ),
  accessNote: string,
  headControls: array(
    shape({
      code: string,
      model: string,
      token: string,
      verified: bool,
      marked: bool,
      reason: string,
      markReason: string,
      checks: array(
        shape({
          id: string,
          title: string,
          instruction: string,
          expected: string,
          reason: string,
          passed: bool,
          token: string,
          result: (v) => v === null || shape({ actorId: string, at: string, observed: string })(v),
        }),
      ),
    }),
  ),
  deviceControls: array(
    shape({
      code: string,
      enabled: bool,
      canCommand: bool,
      canVerify: bool,
      canApply: bool,
      canPrint: bool,
      canPrinted: bool,
      canStick: bool,
      channels: array(
        shape({
          index: string,
          canCommand: bool,
          canCheckCommands: bool,
          canCheckEvent: bool,
          canFail: bool,
          canRetry: bool,
        }),
      ),
    }),
  ),
  finishControls: (v) =>
    v === null ||
    shape({
      rows: array(shape({ key: string, allowed: bool, requirementMet: bool })),
      flags: shape({ pack0: bool, pack1: bool, pack3: bool, sealreceived: bool, sealglue: bool }),
      photos: shape({ devices: bool, box: bool, sealed: bool }),
    })(v),
  objectId: string,
  rowId: string,
  actorId: string,
  role: string,
  revision: (v) => Number.isSafeInteger(v) && (v as number) >= 0,
  source: (v) => ['live', 'snapshot', 'missing'].includes(v as string),
  hasComposition: bool,
  template: string,
  version: string,
  worker: string,
  externalId: string,
  current: stageKey,
  stages: shape(
    Object.fromEntries(
      stageKeys.map((k) => [k, shape({ complete: bool, ...access(stageAccess[k]) })]),
    ),
  ),
  ...access(rowAccess),
  positions: array(
    shape({
      code: string,
      name: string,
      room: string,
      head: bool,
      parent: string,
      sn: string,
      mac: string,
      channels: array(shape({ index: string, name: string, room: string })),
      replace: (v) =>
        v === null ||
        shape({
          dependents: (d) => Array.isArray(d) && d.every((c) => string(c) && !!c),
          blocker: (b) => b === null || blocker(b),
        })(v),
      ...access(positionAccess),
    }),
  ),
  checks: array(
    shape({
      key: string,
      name: string,
      description: string,
      scenario: bool,
      recipe,
      status: (v) => ['passed', 'failed', 'pending'].includes(v as string),
    }),
  ),
  packing: array(shape({ key: string, name: string, checked: bool })),
  events: array(shape({ at: (v) => v === null || string(v), text: string })),
  history: array(shape({ at: (v) => v === null || string(v), text: string })),
  responsible: string,
  returnPanel: bool,
  pauseOther: (v) => v === null || shape({ rowId: string, number: string })(v),
  resumeBlocker: (v) => v === null || blocker(v),
  resumeBlockerAction: (v) => v === null || v === 'start' || v === 'resume',
  returnNotice: (v) =>
    v === null ||
    shape({
      kind: (k) => k === 'assembly' || k === 'service',
      reason: string,
      stage: string,
    })(v),
  workBasis: array(
    shape({
      kind: (v) => v === 'change',
      id: string,
      title: string,
      reason: (v) => typeof v === 'string',
      author: string,
      at: string,
    }),
  ),
  nodes: array(
    shape({
      code: string,
      channel: string,
      name: string,
      room: string,
      label: string,
      type: string,
      bound: bool,
      done: bool,
      group: string,
    }),
  ),
});
/** Проверка ответа getApartmentWorkspace: точная форма DTO и согласованность с запросом и сессией. */
export function workspaceMatches(
  value: unknown,
  request: ApartmentWorkspaceRequest,
  session: { actorId: string; role: string },
): value is ApartmentWorkspace {
  if (!envelope(value)) return false;
  const dto = value as ApartmentWorkspace;
  if (
    dto.objectId !== request.objectId ||
    dto.rowId !== request.rowId ||
    dto.actorId !== session.actorId ||
    dto.role !== session.role
  )
    return false;
  if (dto.source !== 'missing' && dto.hasComposition !== Boolean(dto.positions.length))
    return false;
  if ((dto.source !== 'snapshot' || ['dev', 'manager'].includes(session.role)) && dto.photos.length)
    return false;
  const readonly = dto.source !== 'live' || ['dev', 'manager'].includes(session.role);
  if (
    ['dev', 'manager'].includes(session.role) &&
    (dto.externalId || dto.history.length || dto.returnPanel)
  )
    return false;
  if (
    readonly &&
    (dto.pauseOther !== null ||
      dto.headControls.length ||
      dto.deviceControls.length ||
      dto.finishControls)
  )
    return false;
  if (
    readonly &&
    (dto.positions.some((p) => p.allowedActions.length) ||
      Object.values(dto.stages).some((s) =>
        s.allowedActions.some((a: string) => !['downloadKit', 'downloadSeal'].includes(a)),
      ) ||
      dto.allowedActions.some((a) => !recordActions.includes(a)))
  )
    return false;
  if (['dev', 'manager'].includes(session.role) && dto.allowedActions.length) return false;
  return true;
}
