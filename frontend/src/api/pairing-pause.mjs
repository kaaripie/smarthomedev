// Пауза (UC-11) останавливает сессию поиска UC-07 этой квартиры. Модуль без зависимостей,
// чтобы work-session не импортировал device-pairing (избегаем цикла).
// В демо отмена эмулируется; реальная отмена поиска в УД не подтверждена (нет ручки) —
// см. docs/integration/device-pairing.md, раздел «Пауза».
export function stopPairingForPause(state, row, actorId) {
  const session = state.pairingSearches?.[row?.obj];
  if (!session || session.active !== true || session.rowId !== row.id) return false;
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

// Пауза во время долгой операции на устройстве (применение настроек UC-08): пауза разрешена,
// сервер только регистрирует запрос. Отменить запрос к УД нельзя (ручки нет) — ответ, пришедший
// после паузы, сервер не засчитывает (статус interrupted), следующие команды запрещены до
// безопасного состояния. Продолжение работы запрещено, пока операция running.
export const DEVICE_OPERATION_WAIT = 'Дождитесь завершения операции на устройстве';

export function deviceOperationRunning(row) {
  const op = row?.deviceOperation;
  return Boolean(op && typeof op === 'object' && op.status === 'running');
}

export function markDeviceOperationPause(state, row, actorId) {
  if (!deviceOperationRunning(row)) return false;
  row.deviceOperation = {
    ...row.deviceOperation,
    pauseRequested: true,
    pauseRequestedAt: new Date().toISOString(),
    pauseRequestedBy: actorId || null,
  };
  return true;
}
