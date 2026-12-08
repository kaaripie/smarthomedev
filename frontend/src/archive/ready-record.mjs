// One record per readiness transition, written with the seal in the same transaction.
// The recipient's account, identity links, pairing tokens and photo storage refs are not evidence.
const copy = (value) => structuredClone(value);
const list = (value) => (Array.isArray(value) ? value : []);
const scalar = (value) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

export function captureReadyRecord({ row, at, workerName, document, seal }) {
  const template = row.snapshot || {};
  const rooms = list(template.rooms);
  const roomName = (id) => rooms.find((room) => room.id === id)?.name || '';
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
    positions: list(template.positions).map((p) => ({
      code: scalar(p.code),
      name: scalar(p.name || p.model),
      room: roomName(p.room),
      head: String(p.type || '').startsWith('head-'),
      parent: scalar(p.parent),
      channels: list(p.channels).map((c) => ({
        index: scalar(c.index),
        name: scalar(c.name),
        room: roomName(c.room),
      })),
    })),
    history: list(row.finishJournal)
      .filter((entry) => entry?.text)
      .map((entry) => ({
        at: scalar(entry.at),
        text: scalar(entry.text),
      })),
    document: document || null,
    seal: seal || null,
  });
}
