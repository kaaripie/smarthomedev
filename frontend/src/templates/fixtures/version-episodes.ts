import type { CabinetState } from '../../types/domain.ts';
import {
  openLinkedServiceRequest,
  mirrorLinkedService,
} from '../../shipments_service/service-linked.ts';

// Состояние перед решением: сервисный эпизод уже открыт отдельной командой.
export function seedVersionEpisodes(state: CabinetState) {
  // Сид содержит квартиру a6 (фикстура теста). Доработки нет (Р-130): К5 a5 в решениях не
  // участвует, пока его не вернули в работу.
  const at = '2026-01-01T09:00:00Z';
  const request = openLinkedServiceRequest(state, {
    rowId: 'a6',
    workId: null,
    actorId: 'rp',
    at,
    problem: 'Проверка комплекта',
  });
  request.status = 'Подтверждена';
  mirrorLinkedService(state, request);
  state.rows.find((item) => item.id === request.apt)!.kitStatus = 'K11';
  return state;
}
