// Authorization is evaluated against today's session; attribution comes from historical facts.
// No lookup by resident account, live home, current template or current employee required.
export function archiveProjection(state, row, session) {
  const external = ['dev', 'manager'].includes(session.role);
  const saved = row.readySnapshot;
  const ready =
    saved?.schema === 1 && saved.rowId === row.id && saved.objectId === row.obj ? saved : null;
  const shipment = (state.shipments || []).find(
    (s) => s.obj === row.obj && s.apartmentIds.includes(row.id),
  );
  const receipt = row.resident && row.handoffReceipt;
  const receivedAt = receipt?.receivedAt || row.residentReceivedAt || null;
  const issued = receipt?.invitationIssuedAt;
  const issuedAt = Number.isFinite(issued) ? new Date(issued).toISOString() : issued;
  const events = [
    ...(ready?.at ? [{ at: ready.at, text: 'Комплект завершён' }] : []),
    ...(shipment ? [{ at: shipment.date, text: 'Отгружен застройщику: ' + shipment.basis }] : []),
    ...(issuedAt ? [{ at: issuedAt, text: 'Приглашение сформировано' }] : []),
    ...(row.resident ? [{ at: receivedAt, text: 'Комплект принят жителем' }] : []),
  ];
  return structuredClone({
    objectId: row.obj,
    rowId: row.id,
    actorId: session.actorId,
    role: session.role,
    number: ready?.number || row.number,
    received: !!row.resident,
    receivedAt,
    responsible: external ? receipt?.responsibleName || null : null,
    ready: ready
      ? {
          at: ready.at,
          template: ready.template,
          version: ready.version,
          worker: ready.worker,
          positions: ready.positions,
          document: ready.document,
          seal: ready.seal,
          productionHistory: external ? [] : ready.history,
        }
      : null,
    events,
  });
}

// Keep bulky evidence and staff/recipient-only fields off list DTOs. The archive is a
// separate object-scoped read. The received row must not expose any live-home credentials.
export function archiveRegistryRow(row) {
  if (!row.resident) {
    const { readySnapshot, ...rest } = row;
    delete rest.handoffReceipt;
    return { ...rest, hasReadySnapshot: Boolean(readySnapshot) };
  }
  const keys = [
    'id',
    'obj',
    'number',
    'floor',
    'section',
    'additional',
    'externalId',
    'tpl',
    'version',
    'worker',
    'kitKey',
    'kitLabel',
    'templateLabel',
    'deliveryLabel',
    'shipped',
    'sealed',
    'resident',
    'shipdate',
    'basis',
    'workerLabel',
    'responsible',
  ];
  const saved = row.readySnapshot;
  const positions = saved?.positions;
  return {
    ...Object.fromEntries(keys.filter((key) => key in row).map((key) => [key, row[key]])),
    templateState: { key: 'frozen', label: 'Зафиксирован у жителя' },
    ...(saved?.template
      ? { templateLabel: saved.template, version: Number(saved.version) || row.version }
      : {}),
    ...(saved?.worker ? { workerLabel: saved.worker } : {}),
    ...(Array.isArray(positions)
      ? {
          physicalCount: positions.length,
          logicalCount: positions.reduce((sum, p) => sum + Math.max(1, p.channels.length), 0),
        }
      : {}),
    hasReadySnapshot: Boolean(row.readySnapshot),
  };
}
