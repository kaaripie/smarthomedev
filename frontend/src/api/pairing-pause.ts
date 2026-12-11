import type { CabinetState, PairingSearch, Row } from '../types/domain.ts';

// Legacy change-work cleanup only. A voluntary pause requires an idle search.
export function stopPairingForPause(state: CabinetState, row: Row, actorId: string) {
  const session = state.pairingSearches?.[row?.obj];
  if (!session || !searchView(session)?.active || session.rowId !== row.id) return false;
  session.active = false;
  session.stoppedAt = new Date().toISOString();
  session.stopReason = 'pause';
  session.cancel = 'emulated';
  if (row.pairingHistory !== undefined && !Array.isArray(row.pairingHistory)) return true;
  row.pairingHistory = [
    ...(row.pairingHistory || []),
    {
      text: 'Поиск устройств остановлен',
      detail: `${session.head} · приостановка работы`,
      actorId,
      at: new Date().toISOString(),
      revision: state.revision,
    },
  ];
  return true;
}

// Device commands and session transitions both respect a running settings operation.
export const DEVICE_OPERATION_WAIT = 'Дождитесь завершения операции на устройстве';

export function deviceOperationRunning(row: Row | null | undefined) {
  const op = row?.deviceOperation;
  return Boolean(op && typeof op === 'object' && op.status === 'running');
}

export const SEARCH_WINDOW = 180000;
export const SAFE_POINT_WAIT = 'Дождитесь завершения поиска или операции';

// This deadline also applies after a reload or when the background tab was suspended.
export function searchView<T extends PairingSearch | null | undefined>(
  session: T,
  now = Date.now(),
): T | (PairingSearch & { active: false; stopReason: 'timeout' }) {
  if (!session?.active) return session;
  const started = Date.parse(session.startedAt ?? '');
  const deadline = Number.isFinite(started)
    ? started + SEARCH_WINDOW
    : Date.parse(session.expiresAt ?? '');
  if (Number.isFinite(deadline) && now >= deadline)
    return { ...session, active: false, stopReason: 'timeout' };
  return session;
}

export function safePointReason(state: Pick<CabinetState, 'pairingSearches'> | null, row: Row) {
  const session = searchView(state?.pairingSearches?.[row?.obj]);
  return (session?.active && session.rowId === row.id) ||
    deviceOperationRunning(row) ||
    row?.checkInProgress
    ? SAFE_POINT_WAIT
    : '';
}

// Persist the short-lived check marker to the shared demo store so a different tab cannot
// pause or replace the worker during the adapter call. Always release only our own marker.
export async function duringCheck<T>(
  { read, save }: { read: () => CabinetState; save: (state: CabinetState) => void },
  state: CabinetState,
  row: Row,
  run: () => Promise<T>,
): Promise<T> {
  if (row.checkInProgress) throw Object.assign(new Error(SAFE_POINT_WAIT), { code: 'BLOCKED' });
  const marker = crypto.randomUUID();
  row.checkInProgress = marker;
  save(state);
  try {
    return await run();
  } finally {
    const latest = read();
    const current = latest.rows.find((r) => r.id === row.id);
    if (current?.checkInProgress === marker) {
      delete current.checkInProgress;
      save(latest);
    }
  }
}
