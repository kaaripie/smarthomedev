// Эмуляторы учебного стенда: этот модуль не должен попадать в HTTP-граф.
export const speaker = (api, request) => api.demoSpeakerPhrase(request);
export const hub = (api, request) => api.demoAddServiceHub(request);
export const register = (api, request) => api.demoRegisterServiceAccount(request);
export const home = (api, request) => api.demoCreateServiceHome(request);
export const findDevice = (api, request) => api.demoEmitPairingDevice(request);
export const extra = (api, request) => api.demoAddExtraDevice(request);
export const event = (api, request) => api.demoDeviceEvent(request);
