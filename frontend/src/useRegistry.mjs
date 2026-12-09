import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { applicationApi } from './api/application.mjs';
import { createRegistryReader } from './registry-reader.mjs';

export function useRegistry(api = applicationApi) {
  const [registry, setRegistry] = useState(null),
    [busy, setBusy] = useState(true),
    [error, setError] = useState('');
  const [preview, setPreview] = useState(null),
    [notice, setNotice] = useState(''),
    [decision, setDecision] = useState(null);
  const active = useRef(true),
    gate = useRef(false),
    generation = useRef(0);
  const uncertain = useRef(false);
  // pendingSync — запрос пассивного чтения во время команды не теряется.
  const pendingSync = useRef(false),
    syncRef = useRef(null),
    readerRef = useRef(null);
  const invalidate = useCallback(() => {
    generation.current++;
    setPreview(null);
    setDecision(null);
  }, []);
  const run = useCallback(
    async (operation, refresh = false) => {
      if (gate.current) return;
      if (uncertain.current && !refresh) {
        setError('Результат предыдущей операции неизвестен. Сначала обновите данные.');
        return;
      }
      gate.current = true;
      setBusy(true);
      setError('');
      try {
        return await operation();
      } catch (e) {
        if (active.current) {
          setError(e.message || 'Ошибка операции');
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
    [invalidate],
  );
  const reader = useMemo(
    () =>
      createRegistryReader(() => api.getRegistry(), {
        isActive: () => active.current,
        apply: (next, mode) => {
          if (mode === 'identity') {
            invalidate();
            setNotice('');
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
    } catch (e) {
      // Авторитетный отказ сессии новейшего чтения — fail closed, как у команды: реестра нет,
      // подготовленные действия сброшены. Прочие ошибки пассивного чтения UX не срывают —
      // их покажет следующее явное действие.
      if (active.current && e?.code === 'AUTH_REQUIRED') {
        reader.forget();
        setRegistry(null);
        setError(e.message || 'Ошибка операции');
        invalidate();
      }
    }
  }, [reader, invalidate]);
  syncRef.current = sync;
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
    readManualReturn: api.getManualReturn,
    isDemo: api.mode === 'demo',
    apiMode: api.mode,
    busy,
    error,
    preview,
    decision,
    notice,
    invalidate,
    // Пассивное чтение без блокировки экрана, без сброса неопределённости и без замены
    // снимка реестра: бинарь фото, опрос долгой операции УД.
    query: (operation) => operation(api),
    refresh: () => {
      const operation = async () => {
        invalidate();
        await reload();
      };
      return run(operation, true);
    },
    runApi: (operation) =>
      run(async () => {
        invalidate();
        setNotice('');
        const result = await operation(api);
        await reload();
        return result;
      }),
    prepare: (request) =>
      run(async () => {
        invalidate();
        const ticket = generation.current;
        const result = await api.previewAssignment(request);
        if (active.current && ticket === generation.current) {
          setPreview(result);
          setNotice('');
        }
      }),
    prepareDecision: (request) =>
      run(async () => {
        invalidate();
        const ticket = generation.current;
        const command = { ...request, expectedRevision: registry.revision };
        const result = await api.previewTemplateVersionDecision(command);
        if (active.current && ticket === generation.current) {
          setDecision({ request: command, result });
          setNotice('');
        }
      }),
    confirmDecision: () =>
      run(async () => {
        if (!decision) return;
        const result = await api.decideTemplateVersion(decision.request);
        if (active.current) {
          invalidate();
          setNotice('Решение сохранено. Фактическая конфигурация не изменена.');
        }
        await reload();
        return result;
      }),
    dismissLayoutNote: (rowId) =>
      run(async () => {
        invalidate();
        setNotice('');
        const result = await api.dismissLayoutNote({
          rowId,
          expectedRevision: registry?.revision,
        });
        await reload();
        return result;
      }),
    takeApartment: (request) =>
      run(async () => {
        invalidate();
        setNotice('');
        const result = await api.takeAvailableApartment(request);
        if (active.current) setNotice('Квартира назначена вам. Работа не начата.');
        await reload();
        return result;
      }),
    startAssembly: (request) =>
      run(async () => {
        invalidate();
        setNotice('');
        const result = await api.startAssembly(request);
        await reload();
        if (active.current) setNotice('Сборка начата. Фактический шаблон не изменён.');
        return result;
      }),
    changeWorkSession: (request) =>
      run(async () => {
        invalidate();
        setNotice('');
        const result = await api.changeWorkSession(request);
        await reload();
        if (active.current) {
          setNotice(result.action === 'pause' ? 'Работа приостановлена.' : 'Работа продолжена.');
        }
        return result;
      }),
    confirmHeadMarking: (request) =>
      run(async () => {
        invalidate();
        setNotice('');
        const result = await api.confirmHeadMarking(request);
        await reload();
        if (active.current) setNotice('Маркировка головного устройства сохранена.');
        return result;
      }),
    confirmHeadIdentity: (request) =>
      run(async () => {
        invalidate();
        setNotice('');
        const result = await api.confirmHeadIdentity(request);
        await reload();
        if (active.current) setNotice('Сверка головного устройства сохранена.');
        return result;
      }),
    assign: (targetId) =>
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
          setNotice(`Изменено: ${result.changedIds.length}. Пропущено: ${result.skipped.length}.`);
        }
        await reload();
        return result;
      }),
    reset: () =>
      run(async () => {
        await api.resetDemo();
        invalidate();
        await reload();
        if (active.current) setNotice('Демоданные сброшены');
      }),
  };
}
