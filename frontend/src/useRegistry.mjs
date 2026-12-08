import { useCallback, useEffect, useRef, useState } from 'react';
import { createRegistryApi } from './api/registry.mjs';
const api = createRegistryApi({
  getItem: (key) => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
});
export function useRegistry() {
  const [registry, setRegistry] = useState(null),
    [busy, setBusy] = useState(true),
    [error, setError] = useState('');
  const [preview, setPreview] = useState(null),
    [notice, setNotice] = useState(''),
    [decision, setDecision] = useState(null);
  const active = useRef(true),
    gate = useRef(false),
    generation = useRef(0);
  const invalidate = useCallback(() => {
    generation.current++;
    setPreview(null);
    setDecision(null);
  }, []);
  const run = useCallback(
    async (operation) => {
      if (gate.current) return;
      gate.current = true;
      setBusy(true);
      setError('');
      try {
        return await operation();
      } catch (e) {
        if (active.current) {
          setError(e.message || 'Ошибка операции');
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
    if (active.current) setRegistry(next);
  }, []);
  useEffect(() => {
    active.current = true;
    run(reload);
    return () => {
      active.current = false;
    };
  }, [reload, run]);
  return {
    registry,
    busy,
    error,
    preview,
    decision,
    notice,
    invalidate,
    refresh: () =>
      run(async () => {
        invalidate();
        await reload();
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
