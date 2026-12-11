// Отдельный рабочий контекст сервиса (UC-18) для отгруженной квартиры: только он открывает
// паузу/возобновление наладчику после отгрузки. Обычная наладка shipped-строк не открывается.
// Модуль без зависимостей от service-rules (его импортирует api/work-session.ts – без цикла).
// Все условия перепроверяются по серверному состоянию на каждой команде:
// заявка этой квартиры «Работы начаты», зеркало workCase с её serviceId «В работе»,
// назначенный наладчик квартиры с действующим грантом на объект, квартира не у жителя.
import type { CabinetState, Row } from '../types/domain.ts';
import { objectTechnicians } from '../api/object-technicians.ts';

export const SERVICE_IN_WORK = 'Работы начаты';

export function activeServiceContext(state: CabinetState, row: Row, actorId: string) {
  if (!state || !row || !actorId || row.resident || !row.shipped) return null;
  const requests = (state.services || []).filter(
    (item) => item?.kind === 'request' && item.apt === row.id && item.status === SERVICE_IN_WORK,
  );
  if (requests.length !== 1) return null;
  const [request] = requests;
  const mirror = row.workCase;
  if (
    mirror?.kind !== 'service' ||
    mirror.serviceId !== request.id ||
    mirror.status !== 'В работе' ||
    row.worker !== actorId ||
    (mirror.workerId && mirror.workerId !== actorId) ||
    row.needsReassignment ||
    row.started !== true ||
    !objectTechnicians(state, row.obj).some((person) => person.id === actorId)
  ) {
    return null;
  }
  return { request };
}
