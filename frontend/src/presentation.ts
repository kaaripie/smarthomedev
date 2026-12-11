import type { Row } from './types/domain.ts';
import { templateStateOf } from './registry-view.ts';

export function templateStateLabel(row: Row) {
  const state = templateStateOf(row);
  if (state.key === 'rework' && row.workCase?.kind === 'service') return 'Назначен сервис';
  return state.label;
}
