import type { CabinetState, Row } from '../types/domain.ts';
import { finishGate, currentPacking, type FinishFlow } from '../assembly_finish/projection.ts';
import { packingBlockers } from '../assembly_finish/packing.ts';

// For pre-existing stock/archived records a sealed flag is not an evidence chain.
export function packingProof(state: CabinetState, row: Row, flow?: FinishFlow) {
  if (!row.packing?.done?.at || row.deviceOperation?.status === 'running') return false;
  // Без сборщика finishGate вернёт причину сессии и kit без упаковки не пройдёт проверку ниже.
  const { kit, gate } = finishGate(state, row, row.worker as string, flow);
  if (
    !kit ||
    row.packing.done.at !== row.readySnapshot?.at ||
    row.packing.artifacts?.signature !== gate.signature
  )
    return false;
  return packingBlockers(currentPacking(row, gate), gate).length === 0;
}
