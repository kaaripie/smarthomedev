// One record per readiness transition, written with the seal in the same transaction.
// The recipient's account, identity links, pairing tokens and photo storage refs are not evidence.
const copy = (value) => structuredClone(value);
const list = (value) => (Array.isArray(value) ? value : []);
const scalar = (value) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

// Только реквизиты экземпляра, действительно привязанного к этой позиции.
// Технические идентификаторы сеансов и учётных записей в карточку не передаются.
export function workspacePositions(row, template) {
  const rooms = list(template.rooms);
  const roomName = (id) => rooms.find((room) => room.id === id)?.name || '';
  return list(template.positions).map((p) => {
    const head = String(p.type || '').startsWith('head-');
    const binding = head ? row.headBindings?.[p.code] : row.deviceBindings?.[p.code];
    const confirmed =
      binding?.deviceId &&
      binding.deviceId === row.bound?.[p.code] &&
      (!head || binding.status === 'confirmed');
    return {
      code: scalar(p.code),
      name: scalar(p.name || p.model),
      room: roomName(p.room),
      head,
      parent: scalar(p.parent),
      sn: confirmed ? scalar(binding.sn) : '',
      mac: confirmed ? scalar(binding.mac) : '',
      channels: list(p.channels).map((c) => ({
        index: scalar(c.index),
        name: scalar(c.name),
        room: roomName(c.room),
      })),
    };
  });
}

export function captureReadyRecord({ row, at, workerName, document, seal, facts }) {
  const template = row.snapshot || {};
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
    positions: workspacePositions(row, template),
    ...(facts ? { facts } : {}),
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
