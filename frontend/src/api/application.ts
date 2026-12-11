import type { KeyValueStorage } from '../types/domain.ts';
import type { CabinetApi } from './types/cabinet-api.ts';
import type { HttpApplicationApiOptions } from './http-application.ts';
import { demoBuild } from '../build-mode.ts';
import {
  applicationRoutes,
  createHttpApplicationApi,
  ApplicationApiError,
  demoOperations,
} from './http-application.ts';
import { assemblyFinishFileRoutes } from '../assembly_finish/routes.ts';
import { HEAD_BINDING_DEMO_METHODS } from './head-binding.ts';

/** Параметры выбора адаптера: HTTP (боевой) или демо-эмулятор (только demo-сборка). */
export interface ApplicationApiOptions extends HttpApplicationApiOptions {
  mode?: string;
  storage?: KeyValueStorage;
  notify?: (message: string, options?: { view?: string }) => void;
}

export async function createApplicationApi(
  options: ApplicationApiOptions = {},
): Promise<CabinetApi> {
  const { mode = 'demo' } = options;
  if (mode === 'http') return createHttpApplicationApi(options);
  if (!demoBuild || mode !== 'demo')
    throw new ApplicationApiError('CONFIG', 'Неизвестный режим API');
  const { createDemoApplicationApi } = await import('../demo/application-api.ts');
  const { versionedDemoStorage } = await import('../demo/versioned-storage.ts');
  // Демо-адаптер реализует ту же поверхность операций (application-api.ts).
  return createDemoApplicationApi(
    versionedDemoStorage(options.storage || globalThis.localStorage, options.notify),
    {
      tabSession: options.storage ? undefined : globalThis.sessionStorage,
    },
  ) as unknown as CabinetApi;
}

export function createLazyApplicationApi(options: ApplicationApiOptions = {}): CabinetApi {
  let instance: Promise<CabinetApi> | undefined;
  const api: Record<string, unknown> = { mode: options.mode ?? 'demo' };
  for (const name of [
    'getRegistry',
    'getDeviceOperation',
    ...Object.keys(applicationRoutes),
    ...Object.keys(assemblyFinishFileRoutes),
    ...demoOperations,
    ...(demoBuild && api.mode === 'demo' ? HEAD_BINDING_DEMO_METHODS : []),
  ]) {
    api[name] = async (...args: unknown[]) => {
      instance ||= createApplicationApi(options);
      const target = (await instance) as unknown as Record<
        string,
        (...input: unknown[]) => unknown
      >;
      return target[name](...args);
    };
  }
  return Object.freeze(api) as unknown as CabinetApi;
}

const env: Partial<ImportMetaEnv> = import.meta.env || {};
export const applicationApi = createLazyApplicationApi({
  mode: env.VITE_API_MODE ?? 'demo',
  baseUrl: env.VITE_API_BASE_URL ?? '/api/cabinet/v1',
});
