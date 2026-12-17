import type { CabinetState, Row } from '../types/domain.ts';
import { safePointReason } from './pairing-pause.ts';
import { statusAfterCommand } from './kit-lifecycle.ts';
import { serviceWorkerAssignmentReason } from '../shipments_service/service-rules.ts';

/**
 * Почему квартиру нельзя назначить (kind: worker, release-worker, template, clear-template);
 * '' – можно. Одно правило для предпросмотра реестра и кнопки «Назначить наладчика» в шапке
 * карточки (Р-134).
 */
export function assignmentReason(row: Row, kind: string, state: CabinetState) {
  const { services = [] } = state;
  if (row.resident) return 'Комплект у жителя';
  if (['worker', 'release-worker'].includes(kind) && safePointReason(state, row))
    return safePointReason(state, row);
  if (kind === 'release-worker' || kind === 'clear-template') {
    const status = statusAfterCommand(row, services);
    if (!['K1', 'K2'].includes(status))
      return kind === 'clear-template'
        ? 'Сборка уже началась: снять шаблон нельзя'
        : 'После начала работы наладчика можно только сменить';
    return (kind === 'release-worker' ? row.worker : row.tpl) ? '' : 'Назначение отсутствует';
  }
  if (kind === 'worker') {
    if (statusAfterCommand(row, services) === 'K5') return '';
    const service = serviceWorkerAssignmentReason(row, services);
    if (service !== null) return service;
    // Сохранённый флаг сервиса без записи заявки (эталон reason()).
    if (row.service) return 'Открыт сервис';
  }
  if (row.service) return 'Назначение в сервисе пока не перенесено';
  if (kind === 'template') {
    if (row.shipped) return 'Отгружен: только через сервис';
    if (row.sealed) return 'Комплект собран: шаблон не меняется';
    if (row.started) return 'Сборка уже начата: шаблон не меняется';
    return '';
  }
  if (row.shipped) return 'Назначение через сервисное обращение';
  if (row.sealed) return 'Комплект уже собран';
  if (row.started && !row.paused) return 'Сначала безопасная пауза';
  return '';
}
