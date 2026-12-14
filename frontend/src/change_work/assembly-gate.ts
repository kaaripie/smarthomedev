/**
 * UC-12 · Стык с мастером сборки: когда работа по изменению пропускает квартиру в обычные
 * этапы мастера. Модуль без зависимостей от api/* (во избежание циклов импорта).
 *
 * proto v8.12: до «Применена» наладка по новой конфигурации не ведётся (changePanel —
 * «До начала работ конфигурация не меняется»); после применения — открытые шаги наладки
 * (finishDisassembly: flowState(a).view = 0; applySelectiveUpdate: view = 1|2).
 * Закрытая работа (Завершена/Отменена) — только история и ничего не блокирует (activeChange).
 */
import type { Row, Template } from '../types/domain.ts';
import { activeChange, projectTemplateState } from '../template-versions.ts';

/** Работа по изменению этой квартиры применена и ведётся в мастере. */
export function appliedChangeWork(row: Row) {
  return activeChange(row) && row.changeWork.status === 'Применена' ? row.changeWork : null;
}

/** Контекст сервиса/доработки/изменения, который не пропускает обычный мастер. */
export function changeContextBlocksAssembly(row: Row) {
  const work = activeChange(row) ? row.changeWork : null;
  const applied = work?.status === 'Применена' ? work : null;
  if (work && !applied) return true;
  const own = Boolean(applied && row.workCase?.workId === applied.id);
  if (row.workCase && !own) return true;
  if (row.service && !(own && row.workCase!.kind === 'service')) return true;
  if (row.rework && !(own && row.workCase!.kind === 'rework')) return true;
  return false;
}

/**
 * До применения согласованной доработки/замены мастер не работает с новой конфигурацией.
 * Само ожидание решения по версии блокирует идущую сборку только на упаковке; продолжение
 * приостановленной сборки ждёт решения (workSessionBlocker: TEMPLATE_DECISION_REQUIRED).
 */
export function templateBlocksAssembly(row: Row, templates: Template[]) {
  const state = projectTemplateState(row, templates);
  // A new version alone leaves the current snapshot usable all the way through checks.
  return ['rework', 'replacement'].includes(state.key) && !appliedChangeWork(row);
}
