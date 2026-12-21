import { RETURN_ROLES } from './return-to-work.ts';
type Rec = Record<string, unknown>;
const text = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
const shape = (v: unknown, keys: string[]): v is Rec =>
  (v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.keys(v).every((key) => keys.includes(key))) as boolean;

/**
 * Ответ getReturnToWork: можно ли вернуть комплект в работу и значения по умолчанию.
 * mode: assembly – К5 до отгрузки (Р-130), service – К9, сервис без «Упаковки» (Р-131).
 */
export interface ReturnView {
  objectId: string;
  rowId: string;
  revision: number;
  canReturn: boolean;
  mode: 'assembly' | 'service' | null;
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
      'mode',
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
    ![null, 'assembly', 'service'].includes(v.mode as string | null) ||
    v.canReturn !== (v.mode !== null) ||
    (v.defaultWorker !== null && !text(v.defaultWorker)) ||
    !Array.isArray(v.stages) ||
    !v.stages.every(
      (s: unknown) => shape(s, ['value', 'label']) && text(s.value) && text(s.label),
    ) ||
    !v.stages.some((s: Rec) => s.value === v.defaultStage) ||
    (v.mode === 'service' && v.stages.some((s: Rec) => s.value === 'packing'))
  )
    return false;
  return !v.canReturn || RETURN_ROLES.includes(session.role as string);
}
