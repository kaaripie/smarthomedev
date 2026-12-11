import type { KeyValueStorage } from '../types/domain.ts';
import { createDemoApi } from './demo.ts';
import { createHorecaClient, HorecaError } from './horeca-client.ts';
import { createDemoPlatform } from '../demo/horeca-transport.ts';

export function createRegistryApi(storage: KeyValueStorage) {
  const business = createDemoApi(storage);
  return {
    ...business,
    async getRegistry() {
      const registry = await business.getRegistry();
      const platform = createDemoPlatform(registry);
      const homes = await createHorecaClient(platform.request).getProjectLinks(platform.projectId);
      const byId = new Map(homes.map((home) => [home.homeId, home]));
      return {
        ...registry,
        rows: registry.rows.map((row) => {
          if (row.resident) return row;
          const home = byId.get(platform.homeIds.get(row.id) as string);
          if (!home) throw new HorecaError('MAPPING', 'Нет связи квартиры с цифровым домом');
          return { ...row, number: home.name, platformHomeId: home.homeId };
        }),
      };
    },
  };
}
