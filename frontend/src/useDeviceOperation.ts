import { useEffect, useRef } from 'react';
import type { CabinetApi, Role } from './api/types/index.ts';
import type { Row } from './types/domain.ts';

/** Модель реестра (useRegistry): чтение без снимка и перечитывание реестра. */
export interface DeviceOperationModel {
  query<T>(operation: (api: CabinetApi) => T): T;
  refresh(): Promise<unknown>;
}

const STOP = new Set(['AUTH_REQUIRED', 'FORBIDDEN', 'NOT_FOUND', 'VALIDATION']);

// UC-08: опрос статуса долгой операции УД, пока сервер держит её в running. Решение о завершении
// принимает только сервер: на терминальный статус хук лишь перечитывает реестр (model.refresh).
// Single-flight, ответ старого контекста (actor/role/квартира/операция) отбрасывается,
// остановка при размонтировании, смене контекста и ошибках доступа. Busy не включается.
export function useDeviceOperationPoll(
  model: DeviceOperationModel,
  { apartment, actorId, role }: { apartment: Row | null | undefined; actorId: string; role: Role },
  interval = 1000,
) {
  const op = apartment?.deviceOperation;
  const running =
    op?.status === 'running' && role === 'tech' && apartment!.worker === actorId && Boolean(op.id);
  // running подразумевает apartment и op (op взят из apartment).
  const key = running ? JSON.stringify([actorId, role, apartment!.id, op!.id]) : '';
  const latest = useRef(key);
  const current = useRef(model);
  latest.current = key;
  current.current = model;
  useEffect(() => {
    if (!key) return undefined;
    const [actor, actorRole, rowId, operationId] = JSON.parse(key) as [
      string,
      Role,
      string,
      string,
    ];
    let stopped = false;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (delay: number) => {
      if (!stopped) timer = setTimeout(tick, delay);
    };
    async function tick() {
      if (stopped || inFlight) return;
      inFlight = true;
      let delay = interval;
      try {
        const result = await current.current.query((api) =>
          api.getDeviceOperation({ role: actorRole, actorId: actor, rowId, operationId }),
        );
        if (stopped || latest.current !== key) return;
        if (result?.status !== 'running') {
          // Реестр ещё показывает running: перечитать; эффект закроется сменой ключа.
          await current.current.refresh();
          delay = interval * 2;
        }
      } catch (caught) {
        const error = caught as { code?: string } | null;
        if (STOP.has(error?.code as string)) stopped = true;
        delay = interval * 2;
      } finally {
        inFlight = false;
      }
      schedule(delay);
    }
    schedule(interval);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [key, interval]);
  return running ? op : null;
}
