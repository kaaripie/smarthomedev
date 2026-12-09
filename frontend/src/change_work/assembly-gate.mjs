/**
 * UC-12 · Стык с мастером сборки: когда работа по изменению пропускает квартиру в обычные
 * этапы мастера. Модуль без зависимостей от api/* (во избежание циклов импорта).
 *
 * proto v8.12: до «Применена» наладка по новой конфигурации не ведётся (changePanel —
 * «До начала работ конфигурация не меняется»); после применения — открытые шаги наладки
 * (finishDisassembly: flowState(a).view = 0; applySelectiveUpdate: view = 1|2).
 * Закрытая работа (Завершена/Отменена) — только история и ничего не блокирует (activeChange).
 */
import { activeChange, projectTemplateState } from '../template-versions.mjs';

/** Работа по изменению этой квартиры применена и ведётся в мастере. */
export function appliedChangeWork(row) {
  return activeChange(row) && row.changeWork.status === 'Применена' ? row.changeWork : null;
}

/** Контекст сервиса/доработки/изменения, который не пропускает обычный мастер. */
export function changeContextBlocksAssembly(row) {
  const work = activeChange(row) ? row.changeWork : null;
  const applied = work?.status === 'Применена' ? work : null;
  if (work && !applied) return true;
  const own = Boolean(applied && row.workCase?.workId === applied.id);
  if (row.workCase && !own) return true;
  if (row.service && !(own && row.workCase.kind === 'service')) return true;
  if (row.rework && !(own && row.workCase.kind === 'rework')) return true;
  return false;
}

/**
 * Состояние шаблона, блокирующее этапы мастера: требуется решение инженера по версии либо
 * назначена неприменённая доработка/замена. Применённая работа этапы не блокирует —
 * итоговую проверку и пломбу держат finalStageBlock/versionSealBlock (assembly_finish).
 */
export function templateBlocksAssembly(row, templates) {
  const state = projectTemplateState(row, templates);
  if (state.key === 'decision') return true;
  return ['rework', 'replacement'].includes(state.key) && !appliedChangeWork(row);
}
