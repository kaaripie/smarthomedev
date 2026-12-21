// Поля строки, из которых kitBadges (registry-view.ts) строит бейджи статуса комплекта. Один
// источник для реестра (getRegistry) и диалога «Решения по квартирам»: бейдж одинаков везде.
import type { CabinetState, Row, Template } from '../types/domain.ts';
import { installCheckLabel } from '../install_check/install-check.ts';
import { stages } from '../domain.ts';
import { configuration } from '../template-versions.ts';

export function kitKey(row: Row, catalog: Template[]) {
  if (!configuration(row, catalog)) return 'design';
  if (row.resident || row.shipped || row.sealed) return 'packed';
  if (row.paused) return 'pause';
  return row.started ? 'assembly' : 'ready';
}

/** Минимальная проекция для KitStatusBadges: без идентификаторов приборов и истории. */
/** state – для ярлыка «Проверен» (Р-138): имя отметившего берётся из справочника. */
export function kitBadgeRow(row: Row, catalog: Template[], state?: CabinetState) {
  const installCheck = state ? installCheckLabel(state, row) : undefined;
  const kit = kitKey(row, catalog);
  return {
    kitKey: kit,
    kitLabel: stages[kit as keyof typeof stages],
    ...(row.service ? { service: true } : {}),
    ...(installCheck ? { installCheck } : {}),
    ...(row.workCase ? { workCase: { kind: row.workCase.kind, status: row.workCase.status } } : {}),
  } as Partial<Row>;
}
