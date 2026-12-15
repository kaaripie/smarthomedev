import { notifyFailure } from './notice-channel.ts';
import { useCabinetNotify } from './notify.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { applicationApi } from './api/application.ts';
import { createRegistryReader } from './registry-reader.ts';
import type {
  ApiInput,
  AssignmentPreview,
  CabinetApi,
  RegistrySnapshot,
  RequestOf,
  ResponseOf,
} from './api/types/index.ts';

/** Уведомление ЛК (notify.jsx, слой экранов на JS): текст и вид. */
type CabinetNotify = (text: string, options?: { view?: 'positive' | 'negative' }) => void;
type Failure = Error & { code?: string; outcomeUnknown?: boolean };
interface PreparedDecision {
  request: ApiInput;
  result: ResponseOf<'previewTemplateVersionDecision'>;
}

export function useRegistry(api: CabinetApi = applicationApi) {
  // Граница с JS-экраном: контекст уведомлений задаёт CabinetNotifyScope (notify.jsx).
  const notify = useCabinetNotify() as unknown as CabinetNotify;
  const [registry, setRegistry] = useState<RegistrySnapshot | null>(null),
    [busy, setBusy] = useState(true),
    [error, setError] = useState('');
  const reportFailure = useCallback((text: string) => {
    setError(text);
    notifyFailure(text);
  }, []);
  const [preview, setPreview] = useState<AssignmentPreview | null>(null),
    [decision, setDecision] = useState<PreparedDecision | null>(null);
  const active = useRef(true),
    gate = useRef(false),
    generation = useRef(0);
  const uncertain = useRef(false);
  // pendingSync — запрос пассивного чтения во время команды не теряется.
  const pendingSync = useRef(false),
    syncRef = useRef<(() => Promise<void>) | null>(null),
    readerRef = useRef<ReturnType<typeof createRegistryReader> | null>(null);
  const invalidate = useCallback(() => {
    generation.current++;
    setPreview(null);
    setDecision(null);
  }, []);
  const run = useCallback(
    async <T>(operation: () => Promise<T>, refresh = false): Promise<T | undefined> => {
      if (gate.current) return;
      if (uncertain.current && !refresh) {
        reportFailure('Результат предыдущей операции неизвестен. Сначала обновите данные.');
        return;
      }
      gate.current = true;
      setBusy(true);
      setError('');
      try {
        return await operation();
      } catch (caught) {
        const e = caught as Failure;
        if (active.current) {
          reportFailure(e.message || 'Ошибка операции');
          if (e.outcomeUnknown) uncertain.current = true;
          if (e.code === 'AUTH_REQUIRED') {
            readerRef.current?.forget();
            setRegistry(null);
          }
          invalidate();
        }
      } finally {
        gate.current = false;
        if (active.current) setBusy(false);
        if (pendingSync.current) {
          pendingSync.current = false;
          syncRef.current?.();
        }
      }
    },
    [invalidate, reportFailure],
  );
  const reader = useMemo(
    () =>
      createRegistryReader(() => api.getRegistry(), {
        isActive: () => active.current,
        apply: (next, mode) => {
          if (mode === 'identity') {
            invalidate();
          }
          if (mode !== 'passive') uncertain.current = false;
          setRegistry(next);
        },
      }),
    [api, invalidate],
  );
  readerRef.current = reader;
  const reload = useCallback(async () => {
    await reader.read();
  }, [reader]);
  // Пассивное перечитывание реестра (сведение с проекцией приглашений после UC-20, событие
  // storage из соседнего окна демо): без busy/gate на экране и без ошибок — явное «Обновить
  // данные» покажет их. При неизвестном исходе команды не выполняется: неопределённость
  // снимает только явное обновление. Во время команды откладывается до её завершения.
  const sync = useCallback(async () => {
    if (!active.current || uncertain.current) return;
    if (gate.current) {
      pendingSync.current = true;
      return;
    }
    try {
      await reader.read({ passive: true });
    } catch (caught) {
      const e = caught as Failure | null;
      // Авторитетный отказ сессии новейшего чтения — fail closed, как у команды: реестра нет,
      // подготовленные действия сброшены. Прочие ошибки пассивного чтения UX не срывают —
      // их покажет следующее явное действие.
      if (active.current && e?.code === 'AUTH_REQUIRED') {
        reader.forget();
        setRegistry(null);
        reportFailure(e!.message || 'Ошибка операции');
        invalidate();
      }
    }
  }, [reader, invalidate, reportFailure]);
  syncRef.current = sync;
  useEffect(() => {
    const deadlines = Object.values(registry?.pairingSearches || {})
      .filter((s) => s.active)
      // Нет срока → NaN, отсекается filter(Number.isFinite).
      .map((s) => Date.parse(s.expiresAt as string))
      .concat(
        (registry?.rows || [])
          .map((r) => Date.parse(r.longPauseAt as string))
          .filter((t) => t > Date.now()),
      )
      .filter(Number.isFinite);
    if (!deadlines.length) return;
    const timer = setTimeout(sync, Math.max(0, Math.min(...deadlines) - Date.now()) + 10);
    return () => clearTimeout(timer);
  }, [registry, sync]);
  useEffect(() => {
    active.current = true;
    run(reload, true);
    return () => {
      active.current = false;
      reader.stop();
    };
  }, [reader, reload, run]);
  useEffect(() => {
    if (api.mode !== 'demo' || typeof window === 'undefined') return undefined;
    const onStorage = () => sync();
    window.addEventListener('storage', onStorage);
    window.addEventListener('cabinet:registry-update', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('cabinet:registry-update', onStorage);
    };
  }, [api, sync]);
  return {
    registry,
    sync,
    readArchive: api.getApartmentArchive,
    readWorkspace: api.getApartmentWorkspace,
    readManualReturn: api.getManualReturn,
    isDemo: api.mode === 'demo',
    apiMode: api.mode,
    busy,
    error,
    preview,
    decision,
    invalidate,
    // Пассивное чтение без блокировки экрана, без сброса неопределённости и без замены
    // снимка реестра: бинарь фото, опрос долгой операции УД.
    query: <T>(operation: (api: CabinetApi) => T) => operation(api),
    refresh: () => {
      const operation = async () => {
        invalidate();
        await reload();
      };
      return run(operation, true);
    },
    runApi: <T>(operation: (api: CabinetApi) => Promise<T>) =>
      run(async () => {
        invalidate();
        const result = await operation(api);
        await reload();
        return result;
      }),
    prepare: (request: RequestOf<'previewAssignment'>) =>
      run(async () => {
        invalidate();
        const ticket = generation.current;
        const result = await api.previewAssignment(request);
        if (active.current && ticket === generation.current) {
          setPreview(result);
        }
      }),
    prepareDecision: (request: RequestOf<'previewTemplateVersionDecision'>) =>
      run(async () => {
        invalidate();
        const ticket = generation.current;
        const command = { ...request, expectedRevision: registry?.revision };
        const result = await api.previewTemplateVersionDecision(command);
        if (active.current && ticket === generation.current) {
          setDecision({ request: command, result });
        }
      }),
    confirmDecision: () =>
      run(async () => {
        if (!decision) return;
        const result = await api.decideTemplateVersion(decision.request);
        if (active.current) {
          invalidate();
          notify('Решение сохранено. Фактическая конфигурация не изменена.');
        }
        await reload();
        return result;
      }),
    dismissLayoutNote: (rowId: string) =>
      run(async () => {
        invalidate();
        const result = await api.dismissLayoutNote({
          rowId,
          expectedRevision: registry?.revision,
        });
        await reload();
        return result;
      }),
    takeApartment: (request: RequestOf<'takeAvailableApartment'>) =>
      run(async () => {
        invalidate();
        const result = await api.takeAvailableApartment(request);
        if (active.current) notify('Квартира назначена вам. Работа не начата.');
        await reload();
        return result;
      }),
    startAssembly: (request: RequestOf<'startAssembly'>) =>
      run(async () => {
        invalidate();
        const result = await api.startAssembly(request);
        await reload();
        if (active.current) notify('Сборка начата. Фактический шаблон не изменён.');
        return result;
      }),
    changeWorkSession: (request: RequestOf<'changeWorkSession'>) =>
      run(async () => {
        invalidate();
        const result = await api.changeWorkSession(request);
        await reload();
        if (active.current) {
          notify(result.action === 'pause' ? 'Работа приостановлена.' : 'Работа продолжена.');
        }
        return result;
      }),
    confirmHeadMarking: (request: RequestOf<'confirmHeadMarking'>) =>
      run(async () => {
        invalidate();
        const result = await api.confirmHeadMarking(request);
        await reload();
        if (active.current) notify('Маркировка головного устройства сохранена.');
        return result;
      }),
    confirmHeadIdentity: (request: RequestOf<'confirmHeadIdentity'>) =>
      run(async () => {
        invalidate();
        const result = await api.confirmHeadIdentity(request);
        await reload();
        if (active.current) notify('Сверка головного устройства сохранена.');
        return result;
      }),
    // success – конкретный текст уведомления (карточка квартиры), если назначение прошло без пропусков.
    assign: (targetId: string | null, success?: string) =>
      run(async () => {
        if (!preview) return;
        const result = await api.assign({
          role: preview.role,
          kind: preview.kind,
          ids: preview.items.map((a) => a.id),
          targetId,
          expectedRevision: preview.revision,
        });
        if (active.current) {
          invalidate();
          notify(
            success && result.changedIds.length && !result.skipped.length
              ? success
              : `Изменено: ${result.changedIds.length}. Пропущено: ${result.skipped.length}.`,
          );
        }
        await reload();
        return result;
      }),
    reset: () =>
      run(async () => {
        await api.resetDemo();
        invalidate();
        await reload();
        if (active.current) notify('Демоданные сброшены');
      }),
  };
}
