type Rec = Record<string, unknown>;
const text = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
const shape = (v: unknown, keys: string[]): v is Rec =>
  (v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.keys(v).every((key) => keys.includes(key))) as boolean;

/** Ответ getReturnToWork (Р-130): можно ли вернуть К5 в работу и значения по умолчанию. */
export interface ReturnView {
  objectId: string;
  rowId: string;
  revision: number;
  canReturn: boolean;
  defaultWorker: string | null;
  defaultStage: string;
  stages: Array<{ value: string; label: string }>;
}

export function returnViewMatches(
  v: unknown,
  request: { objectId?: unknown; rowId?: unknown },
  session: { role?: unknown },
) {
  if (
    !shape(v, [
      'objectId',
      'rowId',
      'revision',
      'canReturn',
      'defaultWorker',
      'defaultStage',
      'stages',
    ]) ||
    !text(v.objectId) ||
    !text(v.rowId) ||
    v.objectId !== request.objectId ||
    v.rowId !== request.rowId ||
    !Number.isSafeInteger(v.revision) ||
    (v.revision as number) < 0 ||
    typeof v.canReturn !== 'boolean' ||
    (v.defaultWorker !== null && !text(v.defaultWorker)) ||
    !Array.isArray(v.stages) ||
    !v.stages.every(
      (s: unknown) => shape(s, ['value', 'label']) && text(s.value) && text(s.label),
    ) ||
    !v.stages.some((s: Rec) => s.value === v.defaultStage)
  )
    return false;
  return !v.canReturn || ['admin', 'rp', 'engineer'].includes(session.role as string);
}
