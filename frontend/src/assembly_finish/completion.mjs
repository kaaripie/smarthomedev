// Чистый предикат завершения работ мастера (serviceCompletionBlocker эталона, часть про шаги).
// Только чтение серверной строки R4; браузерные флаги не учитываются.
//
// Источник истины по шагам (stepsDone из finishGate):
//   prep    — row.assemblyStart
//   heads   — row.headStageHistory: переход to:'devices'
//   devices — row.deviceStageHistory: переход to:'tests' (assembly_flow / UC-08)
//   tests   — итоговые проверки готовы (row.finalChecks) + row.finishHistory to:'packing'
//   packing — row.packing.done (в сервисной ветке сохраняется, повторная упаковка не требуется)
// Непройденные проверки — row.finalChecks.results.failures; лишние устройства — flow.extras.

import { defaultFlowAdapter, finishGate, currentPacking } from './projection.mjs';

export const COMPLETION_BLOCKERS = Object.freeze({
  STEPS_NOT_CONFIRMED: 'Сначала повторно подтвердите затронутые шаги наладки',
  CHECKS_FAILED: 'Есть непройденные проверки',
  EXTRA_DEVICES: 'Уберите лишние устройства',
});

/**
 * '' | 'STEPS_NOT_CONFIRMED' | 'CHECKS_FAILED' | 'EXTRA_DEVICES'.
 * Порядок как в эталоне: шаги → проверки → лишние. Fail closed: нет шаблона/строки — шаги не подтверждены.
 * flow — адаптер позиций (в демо finishFlowAdapterFrom(finishFlowAdapter) из api/device-pairing.mjs).
 */
export function assemblyCompletionBlocker(row, state, options = {}) {
  // Третий аргумент: адаптер позиций или { flow, request }. request (заявка сервиса) не нужен:
  // в эталоне startServiceWork ничего не сбрасывает, шаги снимаются только командами изменений
  // (flowInvalidate), а в R4 эти команды удаляют записи, по которым считаются предикаты.
  const flow =
    typeof options?.positionDone === 'function' ? options : options?.flow || defaultFlowAdapter;
  if (!row || !state) return 'STEPS_NOT_CONFIRMED';
  const g = finishGate(state, row, row.workCase?.workerId || row.worker, flow);
  if (!g.kit) return 'STEPS_NOT_CONFIRMED';
  const s = g.gate.stepsDone;
  const packing = row.packing ? currentPacking(row, g.gate) : null;
  const steps =
    s.prep &&
    s.heads &&
    s.devices &&
    s.tests &&
    g.gate.positionsComplete &&
    (Boolean(row.sealed) || packing?.done === true);
  if (!steps) return 'STEPS_NOT_CONFIRMED';
  if (g.gate.failuresCount > 0) return 'CHECKS_FAILED';
  if (g.gate.extras > 0) return 'EXTRA_DEVICES';
  return '';
}
