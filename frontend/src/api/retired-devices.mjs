export function retiredDevice(state, { deviceId, sn, model }) {
  return (state.retiredDevices || []).some(
    (r) =>
      (deviceId && r.deviceId === deviceId) || (sn && model && r.model === model && r.sn === sn),
  );
}
export const retiredMessage = 'Неисправный экземпляр списан и недоступен для привязки';
export function retireDevice(state, binding, row, code, actorId) {
  if (!binding.deviceId || retiredDevice(state, binding))
    throw new Error('Экземпляр не найден или уже списан');
  state.retiredDevices = [
    ...(state.retiredDevices || []),
    {
      deviceId: binding.deviceId,
      sn: binding.sn || '',
      model: binding.model,
      status: 'Неисправен',
      objectId: row.obj,
      rowId: row.id,
      code,
      by: actorId,
      at: new Date().toISOString(),
    },
  ];
}
