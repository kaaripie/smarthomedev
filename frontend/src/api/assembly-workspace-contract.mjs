const string = (v) => typeof v === 'string';
const bool = (v) => typeof v === 'boolean';
const object = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const array = (test) => (v) => Array.isArray(v) && v.every(test);
const shape = (fields) => (v) =>
  object(v) &&
  Object.keys(v).length === Object.keys(fields).length &&
  Object.entries(fields).every(([key, test]) => Object.hasOwn(v, key) && test(v[key]));
const stageKeys = ['preparation', 'heads', 'devices', 'tests', 'packing'];
const stageKey = (v) => stageKeys.includes(v);
const access = (names) => ({
  allowedActions: (v) =>
    Array.isArray(v) && new Set(v).size === v.length && v.every((k) => names.includes(k)),
  blockers: (v) =>
    object(v) &&
    Object.entries(v).every(([k, text]) => names.includes(k) && string(text) && !!text),
});
const rowAccess = ['editParameters', 'pause', 'resume'];
const positionAccess = [
  'bindHead',
  'returnHeadDevice',
  'confirmHeadIdentity',
  'confirmHeadMarking',
  'printHeadLabels',
  'startDevicePairing',
  'rejectPairedDevice',
  'applyDeviceSettings',
  'recordDeviceLabelPrint',
  'setDeviceCheck',
  'sendDeviceCommand',
  'recordChannelFailure',
  'retryChannel',
];
const stageAccess = {
  preparation: ['takeAvailableApartment', 'startAssembly'],
  heads: ['recordHeadCheck'],
  devices: [],
  tests: ['checkKit', 'repeatFinalChecks'],
  packing: ['packKit', 'downloadKit', 'downloadSeal'],
};
const envelope = shape({
  objectId: string,
  rowId: string,
  actorId: string,
  role: string,
  revision: (v) => Number.isSafeInteger(v) && v >= 0,
  source: (v) => ['live', 'snapshot', 'missing'].includes(v),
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
      ...access(positionAccess),
    }),
  ),
  checks: array(
    shape({
      key: string,
      name: string,
      description: string,
      scenario: bool,
      status: (v) => ['passed', 'failed', 'pending'].includes(v),
    }),
  ),
  packing: array(shape({ key: string, name: string, checked: bool })),
  events: array(shape({ at: (v) => v === null || string(v), text: string })),
  history: array(shape({ at: (v) => v === null || string(v), text: string })),
  responsible: string,
  returnPanel: bool,
  pauseOther: (v) => v === null || shape({ rowId: string, number: string })(v),
  nodes: array(
    shape({
      code: string,
      channel: string,
      name: string,
      room: string,
      label: string,
      bound: bool,
      done: bool,
    }),
  ),
});
export function workspaceMatches(dto, request, session) {
  if (
    !envelope(dto) ||
    dto.objectId !== request.objectId ||
    dto.rowId !== request.rowId ||
    dto.actorId !== session.actorId ||
    dto.role !== session.role
  )
    return false;
  if (request.previous && dto.source === 'live') return false;
  const readonly = dto.source !== 'live' || ['dev', 'manager'].includes(session.role);
  if (
    ['dev', 'manager'].includes(session.role) &&
    (dto.externalId || dto.history.length || dto.returnPanel)
  )
    return false;
  if (readonly && dto.pauseOther !== null) return false;
  if (
    readonly &&
    (dto.positions.some((p) => p.allowedActions.length) ||
      Object.values(dto.stages).some((s) =>
        s.allowedActions.some((a) => !['downloadKit', 'downloadSeal'].includes(a)),
      ) ||
      dto.allowedActions.some((a) => a !== 'editParameters'))
  )
    return false;
  if ((request.previous || ['dev', 'manager'].includes(session.role)) && dto.allowedActions.length)
    return false;
  return true;
}
