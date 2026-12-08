import { createRegistryApi } from '../api/registry.mjs';
import { createHeadStageApi } from '../api/head-stage.mjs';

export function createDemoApplicationApi(storage) {
  return Object.freeze({
    mode: 'demo',
    ...createRegistryApi(storage),
    ...createHeadStageApi(storage),
  });
}
