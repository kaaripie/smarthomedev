import { demoBuild } from '../build-mode.mjs';
import {
  applicationRoutes,
  createHttpApplicationApi,
  ApplicationApiError,
  demoOperations,
} from './http-application.mjs';
import { assemblyFinishFileRoutes } from '../assembly_finish/routes.mjs';
import { HEAD_BINDING_DEMO_METHODS } from './head-binding.mjs';

export async function createApplicationApi(options = {}) {
  const { mode = 'demo' } = options;
  if (mode === 'http') return createHttpApplicationApi(options);
  if (!demoBuild || mode !== 'demo')
    throw new ApplicationApiError('CONFIG', 'Неизвестный режим API');
  const { createDemoApplicationApi } = await import('../demo/application-api.mjs');
  const { versionedDemoStorage } = await import('../demo/versioned-storage.mjs');
  return createDemoApplicationApi(
    versionedDemoStorage(options.storage || globalThis.localStorage, options.notify),
    {
      tabSession: options.storage ? undefined : globalThis.sessionStorage,
    },
  );
}

export function createLazyApplicationApi(options = {}) {
  let instance;
  const api = { mode: options.mode ?? 'demo' };
  for (const name of [
    'getRegistry',
    'getDeviceOperation',
    ...Object.keys(applicationRoutes),
    ...Object.keys(assemblyFinishFileRoutes),
    ...demoOperations,
    ...(demoBuild && api.mode === 'demo' ? HEAD_BINDING_DEMO_METHODS : []),
  ]) {
    api[name] = async (...args) => {
      instance ||= createApplicationApi(options);
      return (await instance)[name](...args);
    };
  }
  return Object.freeze(api);
}

const env = import.meta.env || {};
export const applicationApi = createLazyApplicationApi({
  mode: env.VITE_API_MODE ?? 'demo',
  baseUrl: env.VITE_API_BASE_URL ?? '/api/cabinet/v1',
});
