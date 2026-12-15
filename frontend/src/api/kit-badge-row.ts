// Поля строки, из которых kitBadges (registry-view.ts) строит бейджи статуса комплекта. Один
// источник для реестра (getRegistry) и диалога «Решения по квартирам»: бейдж одинаков везде.
import type { Row, Template } from '../types/domain.ts';
import { stages } from '../domain.ts';
import { configuration } from '../template-versions.ts';

/**
 * Состояние доработки собранного комплекта для бейджей реестра и карточки. Сервис (отгруженная
 * квартира) сюда не входит: у него свои бейджи «<статус> + Сервис».
 */
export function reworkState(row: Row): Row['reworkState'] {
  if (row.shipped || row.resident) return undefined;
  const r = row.returnToWork;
  if (r?.status === 'Активен') return !r.startedAt ? 'assigned' : row.paused ? 'paused' : 'active';
  if (!row.rework && row.workCase?.kind !== 'rework') return undefined;
  const started = row.workCase?.status === 'В работе' || row.changeWork?.physicalStarted === true;
  return !started ? 'assigned' : row.paused ? 'paused' : 'active';
}

export function kitKey(row: Row, catalog: Template[]) {
  if (row.kitStatus === 'K4d') return 'longPause';
  if (!configuration(row, catalog)) return 'design';
  if (
    row.resident ||
    row.shipped ||
    row.sealed ||
    row.rework ||
    row.returnToWork?.status === 'Активен'
  )
    return 'packed';
  if (row.paused) return 'pause';
  return row.started ? 'assembly' : 'ready';
}

/** Минимальная проекция для KitStatusBadges: без идентификаторов приборов и истории. */
export function kitBadgeRow(row: Row, catalog: Template[]) {
  const kit = kitKey(row, catalog);
  const rework = reworkState(row);
  return {
    kitKey: kit,
    kitLabel: stages[kit as keyof typeof stages],
    ...(rework ? { reworkState: rework } : {}),
    ...(row.service ? { service: true } : {}),
    ...(row.rework ? { rework: true } : {}),
    ...(row.returnToWork?.kind === 'manual' && row.returnToWork.status === 'Активен'
      ? { manualReturnActive: true }
      : {}),
    ...(row.workCase ? { workCase: { kind: row.workCase.kind, status: row.workCase.status } } : {}),
  } as Partial<Row>;
}
