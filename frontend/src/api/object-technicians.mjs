import { workers } from '../domain.mjs';

// Stored demo state has the account directory; HTTP/read models already provide scoped workers.
export function objectTechnicians(state, objectId) {
  if (Array.isArray(state.people))
    return state.people.filter(
      (p) => p.active && p.roles.includes('tech') && p.objects.includes(objectId),
    );
  return state.workers || workers;
}
