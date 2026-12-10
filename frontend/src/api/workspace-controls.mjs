import { finalChecksView } from '../assembly_finish/final-checks.mjs';
import { currentPacking } from '../assembly_finish/projection.mjs';
import { packingEnabled, photoWindow } from '../assembly_finish/packing.mjs';

// Только признаки разрешённых команд. Модель PDF, фото и внутренние записи стенда
// не копируются в общую карточку даже для работающего сотрудника.
export function finishControls(row, g) {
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
      ['box', 'sealed', 'devices'].map((k) => [k, photoWindow(packing, k, g.gate).open]),
    ),
  };
}

export function deviceControls(view) {
  const flags = (keys) => Object.fromEntries(keys.map((k) => [k, Boolean(view[k])]));
  return {
    code: view.code,
    ...flags(['enabled', 'canCommand', 'canVerify']),
    canApply: Boolean(view.settings.canApply),
    canPrint: Boolean(view.labels.canPrint),
    canPrinted: Boolean(view.labels.canPrinted),
    canStick: Boolean(view.labels.canStick),
    channels: (view.channels || []).map((c) => ({
      index: String(c.index),
      ...Object.fromEntries(
        ['canCommand', 'canCheckCommands', 'canCheckEvent', 'canFail', 'canRetry'].map((k) => [
          k,
          Boolean(c[k]),
        ]),
      ),
    })),
  };
}

export function headControls(p, id, mark, checks) {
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
        title: c.title,
        instruction: c.instruction,
        expected: c.expected,
        reason: c.reason || '',
        passed: Boolean(c.passed),
        token: c.token,
        result: c.result
          ? { actorId: c.result.actorId, at: c.result.at, observed: c.result.observed }
          : null,
      })),
  };
}
