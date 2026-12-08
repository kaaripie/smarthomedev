import { useCallback, useEffect, useRef, useState } from 'react';
import { createDemoApi } from './api/demo.mjs';
const api = createDemoApi({
  getItem: (key) => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
});
export function useRegistry() {
  const [registry, setRegistry] = useState(null),
    [busy, setBusy] = useState(true),
    [error, setError] = useState('');
  const [preview, setPreview] = useState(null),
    [notice, setNotice] = useState('');
  const active = useRef(true),
    gate = useRef(false),
    generation = useRef(0);
  const invalidate = useCallback(() => {
    generation.current++;
    setPreview(null);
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
    notice,
    invalidate,
    refresh: () =>
      run(async () => {
        invalidate();
        await reload();
      }),
    prepare: (request) =>
      run(async () => {
        const ticket = ++generation.current;
        const result = await api.previewAssignment(request);
        if (active.current && ticket === generation.current) {
          setPreview(result);
          setNotice('');
        }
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
