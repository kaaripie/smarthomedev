import type { Row } from '../types/domain.ts';
import { finalChecksView } from '../assembly_finish/final-checks.ts';
import { currentPacking } from '../assembly_finish/projection.ts';
import { packingEnabled, photoWindow } from '../assembly_finish/packing.ts';
import type { finishGate } from '../assembly_finish/projection.ts';
import type {
  WorkspaceChannelControl,
  WorkspaceDeviceControl,
  WorkspaceFinishControls,
  WorkspaceHeadControl,
} from './types/assembly-workspace.ts';

type Flags = Record<string, unknown>;

/** Проекция проверки устройства (deviceCheckView) в той мере, в какой её читают признаки. */
export interface DeviceControlsSource {
  code: string;
  settings: { canApply?: unknown };
  labels: { canPrint?: unknown; canPrinted?: unknown; canStick?: unknown };
  channels?: Array<{ index: number | string }>;
  enabled?: unknown;
  canCommand?: unknown;
  canVerify?: unknown;
}

/** Сверка Hn (headIdentityState) для признаков. */
export interface HeadIdentitySource {
  binding?: { model?: string } | null;
  token?: string | null;
  verified?: boolean;
  reason?: string;
}

/** Проверка Hn из headStageState().checks. */
export interface HeadCheckSource {
  id: string;
  code?: string;
  title?: string;
  instruction?: string;
  expected?: string;
  reason?: string;
  passed?: boolean;
  token?: string;
  result?: { actorId?: string; at?: string; observed?: string } | null;
}

// Только признаки разрешённых команд. Модель PDF, фото и внутренние записи стенда
// не копируются в общую карточку даже для работающего сотрудника.
export function finishControls(
  row: Row,
  g: ReturnType<typeof finishGate>,
): WorkspaceFinishControls | null {
  if (!g.kit) return null;
  const tests = finalChecksView(g.kit, g.results, g.testsActive);
  const packing = currentPacking(row, g.gate);
  return {
    rows: tests.rows.map((r) => ({
      key: r.key,
      allowed: r.allowed,
      requirementMet: r.requirementMet,
    })),
    flags: packingEnabled(packing, g.gate),
    photos: Object.fromEntries(
      (['box', 'sealed', 'devices'] as const).map((k) => [k, photoWindow(packing, k, g.gate).open]),
    ) as WorkspaceFinishControls['photos'],
  };
}

export function deviceControls(view: DeviceControlsSource): WorkspaceDeviceControl {
  const flags = (keys: Array<'enabled' | 'canCommand' | 'canVerify'>) =>
    Object.fromEntries(keys.map((k) => [k, Boolean(view[k])]));
  return {
    code: view.code,
    ...(flags(['enabled', 'canCommand', 'canVerify']) as Pick<
      WorkspaceDeviceControl,
      'enabled' | 'canCommand' | 'canVerify'
    >),
    canApply: Boolean(view.settings.canApply),
    canPrint: Boolean(view.labels.canPrint),
    canPrinted: Boolean(view.labels.canPrinted),
    canStick: Boolean(view.labels.canStick),
    channels: (view.channels || []).map((c) => ({
      index: String(c.index),
      ...(Object.fromEntries(
        ['canCommand', 'canCheckCommands', 'canCheckEvent', 'canFail', 'canRetry'].map((k) => [
          k,
          Boolean((c as Flags)[k]),
        ]),
      ) as Omit<WorkspaceChannelControl, 'index'>),
    })),
  };
}

export function headControls(
  p: { code: string },
  id: HeadIdentitySource,
  mark: { marked?: boolean; reason?: string },
  checks: HeadCheckSource[],
): WorkspaceHeadControl {
  return {
    code: p.code,
    model: id.binding?.model || '',
    token: id.token || '',
    verified: Boolean(id.verified),
    marked: Boolean(mark.marked),
    reason: id.reason || '',
    markReason: mark.reason || '',
    checks: checks
      .filter((c) => c.code === p.code)
      .map((c) => ({
        id: c.id,
        // Текстовые поля плана проверены headStageState (text(...)) до построения проверок.
        title: c.title as string,
        instruction: c.instruction as string,
        expected: c.expected as string,
        reason: c.reason || '',
        passed: Boolean(c.passed),
        token: c.token as string,
        // Сохранённый результат принимается только с текстом наблюдения (recordHeadCheck).
        result: c.result
          ? {
              actorId: c.result.actorId as string,
              at: c.result.at as string,
              observed: c.result.observed as string,
            }
          : null,
      })),
  };
}
