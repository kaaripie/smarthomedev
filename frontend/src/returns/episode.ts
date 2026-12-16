import type { Row } from '../types/domain.ts';
export const pauseReasons = Object.freeze([
  'Нет оборудования',
  'Неисправность',
  'Решение инженера',
  'Прочее',
]);
/** Вид работ сервисной заявки (отчёт исполнителя сервиса). */
export const workTypes = Object.freeze(['По шаблону', 'Сервисные']);
/** Причина возврата этапа при замене устройства: сервис или обычная сборка. */
export const replaceReason = (row: Row) =>
  row?.workCase?.kind === 'service' ? 'service-reset' : 'assembly-replace';
