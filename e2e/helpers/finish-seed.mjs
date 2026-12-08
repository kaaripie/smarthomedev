// Сид для узких UC-09/UC-10 сценариев (НЕ полный путь): этап «Устройства» проходится
// штатными командами UC-08 через API ЛК в node; переход в «Проверку комплекта» делает сервер.
// Полный путь от новой квартиры — tests/assembly-wizard.spec.mjs.
import {
  createDemoDevicePairingApi,
  createDemoPairingGateway,
} from '../../frontend/src/demo/device-pairing-demo.mjs';
import { finishDemoState } from '../../frontend/src/assembly_finish/test-fixtures.mjs';

const KEY = 'smarthome-sdds-registry-v1';

export async function finishSeedViaDeviceApi(state = finishDemoState()) {
  const row = state.rows.find((r) => r.id === 'a3');
  row.phase = 'devices';
  delete row.deviceStageHistory;
  delete row.deviceChecks;
  const data = new Map([[KEY, JSON.stringify(state)]]);
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  const api = createDemoDevicePairingApi(storage, createDemoPairingGateway());
  const rev = () => JSON.parse(data.get(KEY)).revision;
  const call = (name, input = {}) =>
    api[name]({
      role: 'tech',
      actorId: row.worker,
      rowId: 'a3',
      ...input,
      expectedRevision: rev(),
    });
  const labels = async (code) => {
    await call('recordDeviceLabelPrint', { code });
    for (const kind of ['printok', 'device', 'slot'])
      await call('setDeviceCheck', { code, kind, value: true });
  };
  await call('sendDeviceCommand', { code: 'S1', command: 'on' });
  await call('setDeviceCheck', { code: 'S1', kind: 'functional', value: true });
  await labels('S1');
  await api.demoDeviceEvent({ rowId: 'a3', code: 'Ws1', expectedRevision: rev() });
  await call('setDeviceCheck', { code: 'Ws1', kind: 'functional', value: true });
  await labels('Ws1');
  const next = JSON.parse(data.get(KEY));
  const done = next.rows.find((r) => r.id === 'a3');
  if (done.phase !== 'tests') throw new Error('UC-08 не перевёл квартиру в «Проверку комплекта»');
  return next;
}
