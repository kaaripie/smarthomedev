export class HorecaError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const fail = () => {
  throw new HorecaError('CONTRACT', 'Некорректный ответ платформы УД');
};
const text = (value) => typeof value === 'string' && value.trim().length > 0;
const integer = (value) => typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value);

export function createHorecaClient(request) {
  return {
    async getProjectLinks(projectId) {
      if (!text(projectId)) throw new HorecaError('VALIDATION', 'Не задан проект УД');
      const homes = [];
      const seen = new Set();
      let total;
      for (let page = 0; page < 1000; page++) {
        const offset = String(homes.length);
        const response = await request({
          method: 'GET',
          path: `/v2/horeca/project/link/${encodeURIComponent(projectId)}`,
          query: { 'pagination.limit': '100', 'pagination.offset': offset },
        });
        if (response?.status !== 200) {
          throw new HorecaError(
            response?.status === 404 ? 'NOT_FOUND' : 'PLATFORM',
            response?.status === 404 ? 'Проект УД не найден' : 'Ошибка чтения платформы УД',
          );
        }
        const body = response.body;
        const pagination = body?.pagination;
        if (
          !Array.isArray(body?.project_links) ||
          !integer(pagination?.total) ||
          pagination.offset !== offset ||
          pagination.limit !== '100' ||
          body.project_links.length > 100
        )
          fail();
        if (total !== undefined && total !== pagination.total) fail();
        total = pagination.total;
        for (const home of body.project_links) {
          if (!text(home?.home_id) || !text(home?.name) || seen.has(home.home_id)) fail();
          seen.add(home.home_id);
          homes.push({ homeId: home.home_id, name: home.name });
        }
        if (BigInt(homes.length) > BigInt(total)) fail();
        if (BigInt(homes.length) === BigInt(total)) return homes;
        if (!body.project_links.length) fail();
      }
      fail();
    },
  };
}
