import type { Row } from '../types/domain.ts';
export const pauseReasons = Object.freeze([
  'Нет оборудования',
  'Неисправность',
  'Решение инженера',
  'Прочее',
]);
/** Причина возврата этапа при замене устройства: сервис или обычная сборка. */
export const replaceReason = (row: Row) =>
  row?.workCase?.kind === 'service' ? 'service-reset' : 'assembly-replace';
