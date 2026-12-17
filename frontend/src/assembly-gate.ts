/**
 * Стык с мастером сборки: сервисный контекст (workCase/service) не пропускает квартиру в
 * обычные этапы мастера. Р-133: работ по обновлению версии нет – начатый комплект остаётся
 * на своей версии. Модуль без зависимостей от api/* (во избежание циклов импорта).
 */
import type { Row } from './types/domain.ts';

/** Контекст сервиса, который не пропускает обычный мастер. */
export function serviceContextBlocksAssembly(row: Row) {
  return Boolean(row.workCase || row.service);
}
