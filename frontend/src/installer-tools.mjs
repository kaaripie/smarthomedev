import { demoBuild } from './build-mode.mjs';
export const installerTools = demoBuild
  ? async (action, api, request) =>
      (await import('./demo/installer-tools.mjs'))[action](api, request)
  : null;
