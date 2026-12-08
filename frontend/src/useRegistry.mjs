import { useCallback, useEffect, useRef, useState } from 'react';
import { applicationApi } from './api/application.mjs';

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
  const identityKey = useRef(null);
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
          if (e.code === 'AUTH_REQUIRED') setRegistry(null);
          invalidate();
        }
      } finally {
        gate.current = false;
        if (active.current) setBusy(false);
      }
    },
    [invalidate],
  );
  const reload = useCallback(async () => {
    const next = await api.getRegistry();
    if (active.current) {
      const nextIdentity = next.session
        ? JSON.stringify([next.session.actorId, next.session.role])
        : 'demo';
      if (identityKey.current !== nextIdentity) {
        identityKey.current = nextIdentity;
        invalidate();
        setNotice('');
      }
      uncertain.current = false;
      setRegistry(next);
    }
  }, [api, invalidate]);
  useEffect(() => {
    active.current = true;
    run(reload, true);
    return () => {
      active.current = false;
    };
  }, [reload, run]);
  return {
    registry,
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
