import { currentResults, finishKit } from './projection.mjs';
import { finalChecksView } from './final-checks.mjs';
import { LABELS } from './packing.mjs';

// Данные для чтения, одинаковые для всех ролей. В ответ не попадают ссылки
// на фотографии, служебные ID УД, журналы сотрудников или целая модель сценария.
export function workspaceFacts(state, row) {
  const kit = finishKit(state, row);
  const results = kit ? finalChecksView(kit, currentResults(row, kit), false) : null;
  return {
    checks: (results?.rows || []).map((r) => ({
      key: r.key,
      name: r.name,
      description: r.description || '',
      scenario: r.kind === 'scenario' || r.kind === 'local-scenario',
      status: r.checked ? 'passed' : r.failure ? 'failed' : 'pending',
    })),
    packing: Object.entries(LABELS).map(([key, name]) => ({
      key,
      name,
      checked: Boolean(row.packing?.checks?.[key]),
    })),
  };
}
