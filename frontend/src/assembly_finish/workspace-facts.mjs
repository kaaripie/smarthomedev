import { currentResults, finishKit, scenarioModel } from './projection.mjs';
import { finalChecksView } from './final-checks.mjs';
import { LABELS } from './packing.mjs';

function recipe(snapshot, scenario) {
  if (!scenario) return null;
  const r = scenarioModel().scenarioRecipeView(snapshot, scenario);
  const name = (d) => (d ? { name: d.name || '', room: d.room || '' } : null);
  return {
    issuesText: r.issuesText || '',
    orBetweenBlocks: Boolean(r.orBetweenBlocks),
    nonDevice: r.nonDevice.map(({ label, value }) => ({ label, value })),
    groups: r.groups.map((g) => g.map((o) => ({ device: name(o.device), event: o.event }))),
    actions: r.actions.map((x) => ({ target: name(x.target), detail: x.detail })),
  };
}

// Данные для чтения, одинаковые для всех ролей. В ответ не попадают ссылки
// на фотографии, служебные ID УД, журналы сотрудников или целая модель сценария.
export function workspaceFacts(state, row) {
  const kit = finishKit(state, row);
  const results = kit ? finalChecksView(kit, currentResults(row, kit), false) : null;
  const photos = row.packing?.photos || {};
  return {
    photos: [
      ...Object.entries(photos.devices || {}).map(([code, item]) => ['devices', code, item]),
      ['box', '', photos.box],
      ['sealed', '', photos.sealed],
    ]
      .filter(([, , item]) => item?.ref && typeof item.uploadedAt === 'string')
      .map(([kind, code, item]) => ({ kind, code, uploadedAt: item.uploadedAt })),
    checks: (results?.rows || []).map((r) => ({
      key: r.key,
      name: r.name,
      description: Object.hasOwn(kit.legacyIssues || {}, r.key) ? '' : r.description || '',
      recipe: recipe(kit.snapshot, r.scenario),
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
