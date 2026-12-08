import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Список семейств через applicationApi.listTemplateFamilies. Устаревшие ответы
 * (быстрый ввод в поиске, смена роли) отбрасываются; предыдущие данные остаются на экране.
 * @param {{listTemplateFamilies: Function}} api
 * @param {{role: string, actorId?: string, objectId: string, q: string}} input
 */
export function useTemplateFamilies(api, { role, actorId, objectId, q }) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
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
