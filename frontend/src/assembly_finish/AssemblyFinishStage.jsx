import React from 'react';
import { FinalChecksPanel } from './FinalChecksPanel.jsx';
import { PackingPanel } from './PackingPanel.jsx';
import './assembly-finish.css';

/**
 * Точка подключения в AssemblyWorkspace: stage — выбранная вкладка ('tests' | 'packing').
 * Вторая оболочка не создаётся; панели живут внутри существующей карточки наладки.
 * flow — адаптер готовности позиций из assembly_flow (devicePositionDone, pairingExtras).
 */
export function AssemblyFinishStage({ stage, apartment, model, actorId, role, flow }) {
  const props = { apartment, model, actorId, role, flow };
  if (stage === 'tests') return <FinalChecksPanel {...props} />;
  if (stage === 'packing') return <PackingPanel {...props} />;
  return null;
}
