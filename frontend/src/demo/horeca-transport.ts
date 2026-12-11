import type { HorecaRequest, HorecaResponse } from '../api/horeca-client.ts';

export function createDemoPlatform(registry: {
  rows: Array<{ id: string; resident?: unknown; number: string | number }>;
}) {
  const projectId = 'demo-project:o1';
  const homeIds = new Map<string, string>();
  const homes = registry.rows
    .filter((row) => !row.resident)
    .map((row) => {
      const homeId = `demo-home:${row.id}`;
      homeIds.set(row.id, homeId);
      return { home_id: homeId, name: row.number };
    });
  return {
    projectId,
    homeIds,
    async request({ method, path, query }: HorecaRequest): Promise<HorecaResponse> {
      if (method !== 'GET' || path !== `/v2/horeca/project/link/${encodeURIComponent(projectId)}`) {
        return { status: 404, body: 'Not found' };
      }
      const offset = query?.['pagination.offset'];
      const limit = query?.['pagination.limit'];
      if (
        typeof offset !== 'string' ||
        !/^(0|[1-9][0-9]*)$/.test(offset) ||
        typeof limit !== 'string' ||
        !/^[1-9][0-9]*$/.test(limit) ||
        !Number.isSafeInteger(Number(offset)) ||
        !Number.isSafeInteger(Number(limit)) ||
        Number(limit) > 100
      ) {
        return { status: 400, body: { code: 3, message: 'Invalid pagination' } };
      }
      return {
        status: 200,
        body: {
          project_links: structuredClone(
            homes.slice(Number(offset), Number(offset) + Number(limit)),
          ),
          pagination: { offset, limit, total: String(homes.length) },
        },
      };
    },
  };
}
