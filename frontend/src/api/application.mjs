import { demoBuild } from '../build-mode.mjs';
import {
  applicationRoutes,
  createHttpApplicationApi,
  ApplicationApiError,
} from './http-application.mjs';

export async function createApplicationApi(options = {}) {
  const { mode = 'demo' } = options;
  if (mode === 'http') return createHttpApplicationApi(options);
  if (!demoBuild || mode !== 'demo')
    throw new ApplicationApiError('CONFIG', 'Неизвестный режим API');
  const { createDemoApplicationApi } = await import('../demo/application-api.mjs');
  return createDemoApplicationApi(options.storage || globalThis.localStorage);
}

export function createLazyApplicationApi(options = {}) {
  let instance;
  const api = { mode: options.mode ?? 'demo' };
  for (const name of [
    'getRegistry',
    ...Object.keys(applicationRoutes),
    'resetDemo',
    'loadDemo',
    'listDemoAccounts',
    'switchDemoAccount',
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
