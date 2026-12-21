import type { CabinetState, Person } from '../types/domain.ts';
import { deviceModel } from '../api/device-models.ts';
import { devicePositions, pairingSession } from '../api/device-pairing.ts';
import { serviceAssemblyContext } from '../api/service-assembly.ts';

// События приходят от адаптера стенда после успешной команды, не от открытия экрана.
// Старый поиск, заменённый экземпляр и отменённое ожидание никогда не завершают новый.
/** Вход команды стенда: поля тела рабочей команды, на которую реагирует эмулятор. */
export interface StandInput {
  rowId?: string;
  objectId?: string;
  actorId?: string;
  code?: string;
  [extra: string]: unknown;
}

/** Зависимости эмулятора стенда (методы demo/application-api.ts). */
export interface StandDeps {
  read: () => CabinetState;
  resolve: (input: StandInput) => { state: CabinetState; person: Person; objectId: string };
  heads: {
    getHeadBinding(request: StandInput): Promise<{
      revision: number;
      view: {
        binding?: unknown;
        reason?: string;
        hub?: {
          registered: boolean;
          home: unknown;
          hubs: Array<{ model: string; deviceId: string }>;
        } | null;
      };
    }>;
    demoAddServiceHub(request: StandInput): Promise<{ deviceId: string }>;
    demoSpeakerPhrase(request: StandInput): Promise<unknown>;
  };
  devices: {
    demoEmitPairingDevice(request: StandInput): Promise<{ outcome: string; code?: string }>;
    demoDeviceEvent(request: StandInput): Promise<unknown>;
  };
  notify: () => void;
  delay?: number;
}

export function standEvents({ read, resolve, heads, devices, notify, delay = 2400 }: StandDeps) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  function later(key: string, receive: () => Promise<boolean>) {
    clearTimeout(timers.get(key));
    const timer = setTimeout(async () => {
      timers.delete(key);
      try {
        if (await receive()) notify();
      } catch {
        /* Сессия закрыта или операция отменена. */
      }
    }, delay);
    // В Node (тесты) таймер не держит процесс; в браузере unref нет.
    (timer as unknown as { unref?: () => void }).unref?.();
    timers.set(key, timer);
  }
  function context(input: StandInput) {
    const { state, person, objectId } = resolve(input);
    const row = state.rows.find((r) => r.id === input.rowId && r.obj === objectId);
    return person.active &&
      person.roles.includes('tech') &&
      !person.roles.some((r) => r === 'admin' || r === 'manager') &&
      person.objects.includes(objectId) &&
      row?.worker === person.id &&
      !row.paused &&
      ((!row.sealed && !row.shipped && !row.resident) ||
        serviceAssemblyContext(state, row, person.id))
      ? { state, row }
      : null;
  }
  return {
    resume(actorId: string) {
      const state = read();
      for (const row of state.rows) {
        if (row.worker !== actorId || row.paused || row.sealed || row.resident) continue;
        const base = { rowId: row.id, objectId: row.obj, actorId };
        for (const [code, flow] of Object.entries(row.headBindingFlow || {})) {
          if (flow?.serialConfirmed?.by === actorId && !row.bound?.[code])
            this.after('confirmSpeakerSerial', { ...base, code });
        }
        const search = pairingSession(state, row);
        if (
          search?.active &&
          search.rowId === row.id &&
          search.actorId === actorId &&
          search.targetCode
        )
          this.after(
            'startDevicePairing',
            { ...base, code: search.targetCode },
            { sessionId: search.id },
          );
      }
    },
    async stock(input: StandInput) {
      const ctx = context(input);
      if (!ctx) return;
      const positions = ctx.row.snapshot?.positions || [];
      const reserved = new Set<string>();
      for (const p of positions.filter((p) => p.type === 'head-hub')) {
        const request = { ...input, role: 'tech', code: p.code };
        const { view, revision } = await heads.getHeadBinding(request);
        if (view.binding || view.reason || !view.hub?.registered || !view.hub.home) continue;
        const candidate = view.hub.hubs.find(
          (h) => h.model === p.model && !reserved.has(h.deviceId),
        );
        if (candidate) reserved.add(candidate.deviceId);
        else
          reserved.add(
            (await heads.demoAddServiceHub({ ...request, expectedRevision: revision })).deviceId,
          );
      }
    },
    after(name: string, input: StandInput, result?: { sessionId?: string }) {
      if (name === 'confirmSpeakerSerial') {
        const fingerprint = JSON.stringify(
          read().rows.find((r) => r.id === input.rowId)?.headBindingFlow?.[input.code as string]
            ?.serialConfirmed,
        );
        later('head:' + input.rowId + ':' + input.code, async () => {
          const ctx = context(input);
          if (
            !ctx ||
            ctx.row.bound?.[input.code as string] ||
            !fingerprint ||
            JSON.stringify(ctx.row.headBindingFlow?.[input.code as string]?.serialConfirmed) !==
              fingerprint
          )
            return false;
          await heads.demoSpeakerPhrase({
            ...input,
            role: 'tech',
            expectedRevision: ctx.state.revision,
          });
          return true;
        });
      } else if (name === 'startDevicePairing') {
        later('search:' + input.objectId, async () => {
          const ctx = context(input);
          if (!ctx) return false;
          const session = pairingSession(ctx.state, ctx.row);
          if (
            !session?.active ||
            // startDevicePairing всегда передаёт результат команды (sessionId).
            session.id !== result!.sessionId ||
            session.targetCode !== input.code
          )
            return false;
          const found = await devices.demoEmitPairingDevice({
            ...input,
            expectedRevision: ctx.state.revision,
          });
          if (found.outcome === 'bound') await this.sensor(input, found.code as string);
          return true;
        });
      }
    },
    async activeSensors(input: StandInput) {
      const ctx = context(input);
      if (ctx?.row.phase !== 'devices' || !ctx.row.started) return;
      for (const p of devicePositions(ctx.row, ctx.state.templates)) {
        const id = ctx.row.bound?.[p.code];
        if (id && ctx.row.deviceEvidence?.[p.code]?.fresh?.deviceId !== id)
          await this.sensor(input, p.code);
      }
    },
    async sensor(input: StandInput, code: string) {
      const ctx = context(input);
      if (!ctx) return;
      const p = devicePositions(ctx.row, ctx.state.templates).find((v) => v.code === code);
      if (!p || !ctx.row.bound?.[code]) return;
      const model = deviceModel(p.model);
      if (model.channels === 1 && !['switch', 'relay'].includes(model.behavior))
        await devices.demoDeviceEvent({ ...input, code, expectedRevision: ctx.state.revision });
    },
    clear() {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
}
