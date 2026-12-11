// Статусы строки реестра. Источники: api/kit-lifecycle.ts (kitStatuses, схема хранения 3),
// kitKey в api/demo.ts (этап реестра), template-versions.ts (templateStates),
// api/registry-row-contract.ts (EXTERNAL_KIT_FILTERS).
export { kitStatuses as KIT_STATUSES } from '../kit-lifecycle.ts';
export type { KitStatus } from '../../types/domain.ts';

/** Этап комплекта в реестре (row.kitKey; подписи — registry.stages). */
export const STAGE_KEYS = ['design', 'ready', 'assembly', 'pause', 'longPause', 'packed'] as const;
export type RowStatus = (typeof STAGE_KEYS)[number];

/** Состояние шаблона квартиры (row.templateState.key). */
export const TEMPLATE_STATE_KEYS = [
  'none',
  'applied',
  'decision',
  'rework',
  'keep',
  'replacement',
  'frozen',
] as const;
export type TemplateStateKey = (typeof TEMPLATE_STATE_KEYS)[number];

/** Подпись статуса комплекта K1–K14/K4d. */
export type KitStatusLabel = string;
