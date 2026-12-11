// Эмуляторы учебного стенда: этот модуль не должен попадать в HTTP-граф.
import type { InstallerStandApi, StandRequest } from '../installer-tools.ts';

export const speaker = (api: InstallerStandApi, request: StandRequest) =>
  api.demoSpeakerPhrase(request);
export const hub = (api: InstallerStandApi, request: StandRequest) =>
  api.demoAddServiceHub(request);
export const register = (api: InstallerStandApi, request: StandRequest) =>
  api.demoRegisterServiceAccount(request);
export const home = (api: InstallerStandApi, request: StandRequest) =>
  api.demoCreateServiceHome(request);
export const findDevice = (api: InstallerStandApi, request: StandRequest) =>
  api.demoEmitPairingDevice(request);
export const extra = (api: InstallerStandApi, request: StandRequest) =>
  api.demoAddExtraDevice(request);
export const event = (api: InstallerStandApi, request: StandRequest) =>
  api.demoDeviceEvent(request);
