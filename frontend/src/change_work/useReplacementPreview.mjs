import { useEffect, useRef, useState } from 'react';

export function useReplacementPreview(model, base, targetId) {
  const [attempt, setAttempt] = useState(0);
  const [entry, setEntry] = useState(null);
  const key = JSON.stringify([
    base.rowId,
    base.expectedRevision,
    base.role,
    base.actorId,
    targetId,
    attempt,
  ]);
  const latest = useRef({ model, base });
  latest.current = { model, base };

  useEffect(() => {
    let active = true;
    const { model: current, base: request } = latest.current;
    async function load() {
      try {
        const result = await current.runApi((api) =>
          api.previewTemplateReplacement({ ...request, targetId: targetId || undefined }),
        );
        if (!result?.target?.id || (targetId && result.target.id !== targetId)) {
          throw new Error('Не удалось получить актуальный отчёт');
        }
        if (active) setEntry({ key, result });
      } catch {
        if (active) setEntry({ key, failed: true });
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [key, targetId]);

  return {
    preview: entry?.key === key ? (entry.result ?? null) : null,
    failed: entry?.key === key && entry.failed === true,
    retry: () => setAttempt((value) => value + 1),
  };
}
