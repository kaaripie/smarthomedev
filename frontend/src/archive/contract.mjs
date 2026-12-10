// Read-only wire DTO derived from archiveProjection and the two frozen PDF models.
// Validate the full JSON shape before the adapter resolves, including PDF tables and pins.
// Never silently strip a new field: exposing it requires an explicit contract change.
const string = (v) => typeof v === 'string';
const bool = (v) => typeof v === 'boolean';
const nullable = (check) => (v) => v === null || check(v);
const array = (check, length) => (v) =>
  Array.isArray(v) && (length === undefined || v.length === length) && v.every(check);
const strings = array(string);
const structure = (fields) => (v) =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).length === Object.keys(fields).length &&
  Object.entries(fields).every(([key, check]) => Object.hasOwn(v, key) && check(v[key]));
const roles = ['admin', 'rp', 'engineer', 'tech', 'dev', 'manager'];
const positionFields = {
  code: string,
  name: string,
  room: string,
  parent: string,
  head: bool,
  channels: array(structure({ index: string, name: string, room: string })),
};
const oldPosition = structure(positionFields);
const identifiedPosition = structure({ ...positionFields, sn: string, mac: string });
const position = (v) => oldPosition(v) || identifiedPosition(v);
const events = array(structure({ at: nullable(string), text: string }));
const table = (n) => ({
  heading: string,
  headers: array(string, n),
  widths: array((v) => Number.isFinite(v) && v > 0, n),
  rows: array(array(string, n)),
});
const headingLines = structure({ heading: string, lines: strings });
const raster = (v) =>
  string(v) && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(v);
const coordinate = (v) => Number.isFinite(v) && v >= 0 && v <= 100;
const documentShape = structure({
  title: string,
  subtitle: string,
  meta: array(string, 5),
  fileName: string,
  composition: structure({ ...table(3), total: string, note: string }),
  layout: structure({
    heading: string,
    revision: string,
    demoNote: string,
    image: nullable(raster),
    pins: array(structure({ code: string, x: coordinate, y: coordinate })),
    pinSize: (v) => ['S', 'M', 'L'].includes(v),
    missing: strings,
    notesHeading: string,
    notes: array(headingLines),
  }),
  codes: structure(table(5)),
  procedure: headingLines,
});
const seal = structure({ title: string, lines: array(string, 5), fileName: string, alt: string });
const ready = structure({
  at: string,
  template: string,
  version: string,
  worker: string,
  positions: array(position),
  document: nullable(documentShape),
  seal: nullable(seal),
  productionHistory: events,
});
const envelope = structure({
  objectId: string,
  rowId: string,
  actorId: string,
  role: (v) => roles.includes(v),
  number: (v) => string(v) || Number.isSafeInteger(v),
  received: bool,
  receivedAt: nullable(string),
  responsible: nullable(string),
  ready: nullable(ready),
  events,
});

export function archiveMatches(result, payload, session) {
  if (
    !payload.rowId ||
    !payload.objectId ||
    !envelope(result) ||
    result.rowId !== payload.rowId ||
    result.objectId !== payload.objectId ||
    result.actorId !== session.actorId ||
    result.role !== session.role
  )
    return false;
  const external = ['dev', 'manager'].includes(session.role);
  if ((!external || !result.received) && result.responsible !== null) return false;
  if (!result.received && result.receivedAt !== null) return false;
  if (external && result.ready?.productionHistory.length) return false;
  const { document, seal } = result.ready || {};
  return (
    (!document || document.fileName === 'KIT-' + result.number + '-document.pdf') &&
    (!seal || seal.fileName === 'KIT-' + result.number + '-seal.pdf')
  );
}
