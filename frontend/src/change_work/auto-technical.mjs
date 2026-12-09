import { testsBlockers } from '../assembly_finish/projection.mjs';
import { finishTechnical } from './engine.mjs';
import { finishTechnicalReason } from './rules.mjs';

// Вызывается внутри команды ЛК: сначала фиксируются результаты, затем строится свежая проекция.
// Никакой этап или задание здесь не подтверждается за наладчика.
export function reconcileUpdateTechnical(state, row, actorId, view, at) {
  const work = row.changeWork;
  if (
    work?.kind !== 'update' ||
    work.status !== 'Применена' ||
    row.shipped ||
    work.nextTarget ||
    work.target?.id !== row.tpl
  )
    return;
  const { gate } = view;
  const ready =
    gate.active === true &&
    gate.stepsDone.tests === true &&
    !testsBlockers(gate).length &&
    Array.isArray(work.tasks) &&
    work.tasks.every((_, i) => work.checks?.[i] === true);
  if (!ready) {
    if (work.technicalComplete && row.worker === actorId) {
      work.technicalComplete = false;
      delete work.technicalCompletedAt;
    }
    return;
  }
  if (!finishTechnicalReason(state, row, 'tech', actorId, gate)) finishTechnical(row, { at });
}
