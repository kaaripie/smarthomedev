import { templateStateOf } from './registry-view.mjs';

export function templateStateLabel(row) {
  const state = templateStateOf(row);
  if (state.key === 'rework' && row.workCase?.kind === 'service') return 'Назначен сервис';
  return state.label;
}
