import type { CabinetState } from '../types/domain.ts';
import { workers } from '../domain.ts';

// Stored demo state has the account directory; HTTP/read models already provide scoped workers.
export function objectTechnicians(state: CabinetState, objectId: string) {
  if (Array.isArray(state.people))
    return state.people.filter(
      (p) => p.active && p.roles.includes('tech') && p.objects.includes(objectId),
    );
  return state.workers || workers;
}
