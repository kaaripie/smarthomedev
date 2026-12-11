import type { CabinetState, Row, ScenarioInput } from '../types/domain.ts';
import type { ScenarioTemplate } from '../scenarios/model.ts';
import { currentResults, finishKit, scenarioModel } from './projection.ts';
import { finalChecksView, type FinalKit } from './final-checks.ts';
import { LABELS, type PackingPhoto, type PackingState } from './packing.ts';

function recipe(snapshot: ScenarioTemplate, scenario: ScenarioInput | undefined) {
  if (!scenario) return null;
  const r = scenarioModel().scenarioRecipeView(snapshot, scenario);
  const name = (d: { name?: string; room?: string } | null) =>
    d ? { name: d.name || '', room: d.room || '' } : null;
  return {
    issuesText: r.issuesText || '',
    orBetweenBlocks: Boolean(r.orBetweenBlocks),
    nonDevice: r.nonDevice.map(({ label, value }) => ({ label, value })),
    groups: r.groups.map((g) => g.map((o) => ({ device: name(o.device), event: o.event }))),
    // Текст действия задан для каждого вида действия опубликованного сценария.
    actions: r.actions.map((x) => ({ target: name(x.target), detail: x.detail as string })),
  };
}

// Данные для чтения, одинаковые для всех ролей. В ответ не попадают ссылки
// на фотографии, служебные ID УД, журналы сотрудников или целая модель сценария.
export type WorkspaceFacts = ReturnType<typeof workspaceFacts>;

export function workspaceFacts(state: CabinetState, row: Row) {
  const kit = finishKit(state, row);
  const results = kit ? finalChecksView(kit, currentResults(row, kit), false) : null;
  const photos: Partial<PackingState['photos']> = row.packing?.photos || {};
  return {
    photos: (
      [
        ...Object.entries(photos.devices || {}).map(([code, item]) => ['devices', code, item]),
        ['box', '', photos.box],
        ['sealed', '', photos.sealed],
      ] as Array<['devices' | 'box' | 'sealed', string, PackingPhoto | null | undefined]>
    )
      .filter(([, , item]) => item?.ref && typeof item.uploadedAt === 'string')
      // Фильтр выше оставил только записи с фото.
      .map(([kind, code, item]) => ({ kind, code, uploadedAt: item!.uploadedAt })),
    // Строки есть только при найденном комплекте (results !== null).
    checks: (results?.rows || []).map((r) => ({
      key: r.key,
      name: r.name,
      // finishKit не возвращает legacyIssues: чтение сохранено как в исходном коде.
      description: Object.hasOwn((kit as FinalKit).legacyIssues || {}, r.key)
        ? ''
        : r.description || '',
      recipe: recipe(kit!.snapshot, r.scenario),
      scenario: r.kind === 'scenario' || r.kind === 'local-scenario',
      status: (r.checked ? 'passed' : r.failure ? 'failed' : 'pending') as
        | 'passed'
        | 'failed'
        | 'pending',
    })),
    packing: Object.entries(LABELS).map(([key, name]) => ({
      key,
      name,
      checked: Boolean(row.packing?.checks?.[key]),
    })),
  };
}
