import { useEffect, useRef, useState } from 'react';
import type { CabinetApi, Role } from '../api/types/index.ts';

/** Модель панели: доступ к API через runApi (useRegistry). */
export interface ReplacementPreviewModel {
  runApi<T>(operation: (api: CabinetApi) => Promise<T>): Promise<T>;
}
/**
 * Поля запроса previewTemplateReplacement (подмножество ChangeWorkRequest из methods.ts; тип
 * не импортируется оттуда, чтобы модуль эмулятора не попадал в статический HTTP-граф).
 */
export interface ReplacementPreviewBase {
  rowId?: string;
  expectedRevision?: number;
  role?: Role;
  actorId?: string;
  [field: string]: unknown;
}
/** Ответ previewTemplateReplacement: хук проверяет только target.id, остальное — экрану. */
export type ReplacementPreview = { target?: { id?: string } | null } & Record<string, unknown>;
type Entry = { key: string; result?: ReplacementPreview; failed?: boolean };

export function useReplacementPreview(
  model: ReplacementPreviewModel,
  base: ReplacementPreviewBase,
  targetId: string | null | undefined,
) {
  const [attempt, setAttempt] = useState(0);
  const [entry, setEntry] = useState<Entry | null>(null);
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
        const result = (await current.runApi((api) =>
          api.previewTemplateReplacement({ ...request, targetId: targetId || undefined }),
        )) as ReplacementPreview | null;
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
