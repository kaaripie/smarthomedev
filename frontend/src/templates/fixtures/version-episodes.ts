import type { CabinetState } from '../../types/domain.ts';
import { openStartedService } from '../../shipments_service/service-rules.ts';

// Состояние перед решением: сервис a6 уже начат «Вернуть в работу» (Р-131).
export function seedVersionEpisodes(state: CabinetState) {
  // Сид содержит квартиру a6 (фикстура теста). Доработки нет (Р-130): К5 a5 в решениях не
  // участвует, пока его не вернули в работу.
  const at = '2026-01-01T09:00:00Z';
  const row = state.rows.find((item) => item.id === 'a6')!;
  openStartedService(state, row, {
    by: 'rp',
    byName: 'РП Демо',
    problem: 'Проверка комплекта',
    stage: 'tests',
    worker: row.worker as string,
    at,
  });
  Object.assign(row, { sealed: false, started: true, paused: false, phase: 'tests' });
  if (row.kitStatus) row.kitStatus = 'K12';
  return state;
}
