import { useCallback, useEffect, useRef, useState } from 'react';
import type { TemplateFamilyList } from '../api/types/index.ts';

/** Вход списка: роль и учётная запись сессии, объект и строка поиска. */
export interface TemplateFamiliesInput {
  role: string;
  actorId?: string;
  objectId: string;
  q: string;
}

interface TemplateFamiliesState {
  data: TemplateFamilyList | null;
  error: unknown;
  loading: boolean;
}

/**
 * Список семейств через applicationApi.listTemplateFamilies. Устаревшие ответы
 * (быстрый ввод в поиске, смена роли) отбрасываются; предыдущие данные остаются на экране.
 */
export function useTemplateFamilies(
  api: { listTemplateFamilies: (input: TemplateFamiliesInput) => Promise<TemplateFamilyList> },
  { role, actorId, objectId, q }: TemplateFamiliesInput,
) {
  const [state, setState] = useState<TemplateFamiliesState>({
    data: null,
    error: null,
    loading: true,
  });
  const [tick, setTick] = useState(0);
  const sequence = useRef(0);
  useEffect(() => {
    const current = ++sequence.current;
    setState((previous) => ({ ...previous, loading: true }));
    api.listTemplateFamilies({ role, actorId, objectId, q }).then(
      (data) => current === sequence.current && setState({ data, error: null, loading: false }),
      (error) => current === sequence.current && setState({ data: null, error, loading: false }),
    );
  }, [api, role, actorId, objectId, q, tick]);
  const reload = useCallback(() => setTick((value) => value + 1), []);
  return { ...state, reload };
}
