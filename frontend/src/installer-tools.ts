import { demoBuild } from './build-mode.ts';

// Типы живут здесь, а не в demo/: удаление демо-каталога не ломает typecheck.
/** Запрос к эмулятору стенда: поля задаёт экран установщика. */
export type StandRequest = Record<string, unknown>;
export type StandMethod = (request: StandRequest) => Promise<unknown>;
/** Демо-методы эмулятора API, которые вызывает инструментарий установщика. */
export interface InstallerStandApi {
  demoSpeakerPhrase: StandMethod;
  demoAddServiceHub: StandMethod;
  demoRegisterServiceAccount: StandMethod;
  demoCreateServiceHome: StandMethod;
  demoEmitPairingDevice: StandMethod;
  demoAddExtraDevice: StandMethod;
  demoDeviceEvent: StandMethod;
}

type InstallerAction = 'speaker' | 'hub' | 'register' | 'home' | 'findDevice' | 'extra' | 'event';

export const installerTools = demoBuild
  ? async (action: InstallerAction, api: InstallerStandApi, request: StandRequest) =>
      (await import('./demo/installer-tools.ts'))[action](api, request)
  : null;
