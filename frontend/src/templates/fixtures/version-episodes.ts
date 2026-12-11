import type { CabinetState } from '../../types/domain.ts';
import {
  openLinkedServiceRequest,
  mirrorLinkedService,
} from '../../shipments_service/service-linked.ts';

// Состояние перед решением: оба эпизода уже открыты отдельными командами.
export function seedVersionEpisodes(state: CabinetState) {
  // Сид содержит квартиры a5 и a6 (фикстура теста).
  const row = state.rows.find((item) => item.id === 'a5')!;
  const at = '2026-01-01T09:00:00Z';
  Object.assign(row, {
    kitStatus: 'K6',
    sealed: false,
    started: true,
    paused: true,
    returnToWork: {
      id: 'RET-1',
      kind: 'manual',
      status: 'Активен',
      basis: 'Проверка на стенде',
      by: 'rp',
      at,
      newBox: false,
    },
  });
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
