import { finishGate, currentPacking } from '../assembly_finish/projection.mjs';
import { packingBlockers } from '../assembly_finish/packing.mjs';

// For pre-existing stock/archived records a sealed flag is not an evidence chain.
export function packingProof(state, row, flow) {
  if (!row.packing?.done?.at || row.deviceOperation?.status === 'running') return false;
  const { kit, gate } = finishGate(state, row, row.worker, flow);
  if (
    !kit ||
    row.packing.done.at !== row.readySnapshot?.at ||
    row.packing.artifacts?.signature !== gate.signature
  )
    return false;
  return packingBlockers(currentPacking(row, gate), gate).length === 0;
}
