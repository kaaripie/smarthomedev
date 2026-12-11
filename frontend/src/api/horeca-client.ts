export class HorecaError extends Error {
  declare code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const fail = (): never => {
  throw new HorecaError('CONTRACT', 'Некорректный ответ платформы УД');
};
const text = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
const integer = (value: unknown) => typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value);

/** Запрос к платформе УД (транспорт подставляется: демо или HTTP). */
export interface HorecaRequest {
  method: 'GET';
  path: string;
  query?: Record<string, string>;
}
export interface HorecaResponse {
  status: number;
  body: unknown;
}
export type HorecaTransport = (request: HorecaRequest) => Promise<HorecaResponse>;
/** Ответ GET /v2/horeca/project/link/{projectId} (строковые числа, как в gRPC-gateway). */
interface ProjectLinksBody {
  project_links?: Array<{ home_id?: unknown; name?: unknown } | null>;
  pagination?: { total?: unknown; offset?: unknown; limit?: unknown };
}
export interface ProjectHome {
  homeId: string;
  name: string;
}

export function createHorecaClient(request: HorecaTransport) {
  return {
    async getProjectLinks(projectId: unknown): Promise<ProjectHome[]> {
      if (!text(projectId)) throw new HorecaError('VALIDATION', 'Не задан проект УД');
      const homes: ProjectHome[] = [];
      const seen = new Set<string>();
      let total: string | undefined;
      for (let page = 0; page < 1000; page++) {
        const offset = String(homes.length);
        const response = await request({
          method: 'GET',
          path: `/v2/horeca/project/link/${encodeURIComponent(projectId as string)}`,
          query: { 'pagination.limit': '100', 'pagination.offset': offset },
        });
        if (response?.status !== 200) {
          throw new HorecaError(
            response?.status === 404 ? 'NOT_FOUND' : 'PLATFORM',
            response?.status === 404 ? 'Проект УД не найден' : 'Ошибка чтения платформы УД',
          );
        }
        const body = response.body as ProjectLinksBody | null | undefined;
        const pagination = body?.pagination;
        if (
          !Array.isArray(body?.project_links) ||
          !integer(pagination?.total) ||
          pagination!.offset !== offset ||
          pagination!.limit !== '100' ||
          body.project_links.length > 100
        )
          fail();
        // Проверка выше гарантирует body.project_links и строковый pagination.total.
        const links = body!.project_links!;
        if (total !== undefined && total !== pagination!.total) fail();
        total = pagination!.total as string;
        for (const home of links) {
          if (!text(home?.home_id) || !text(home?.name) || seen.has(home!.home_id as string))
            fail();
          const homeId = home!.home_id as string;
          seen.add(homeId);
          homes.push({ homeId, name: home!.name as string });
        }
        if (BigInt(homes.length) > BigInt(total)) fail();
        if (BigInt(homes.length) === BigInt(total)) return homes;
        if (!links.length) fail();
      }
      return fail();
    },
  };
}
