import type { SessionBlocker } from '../api/session-blockers.ts';
type Rec = Record<string, unknown>;
const text = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
const shape = (v: unknown, keys: string[]): v is Rec =>
  (v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.keys(v).every((key) => keys.includes(key))) as boolean;

/** Ответ getReturnView (UC-21): возможность возврата и активная доработка. */
export interface ReturnView {
  objectId: string;
  rowId: string;
  revision: number;
  canReturn: boolean;
  active: ReturnActiveWork | null;
}
export interface ReturnActiveWork {
  id: string;
  basis: string;
  author: string;
  at: string;
  state: 'Назначена' | 'В работе' | 'Пауза';
  canCancel: boolean;
  canPerform: boolean;
  canPause: boolean;
  workList: string;
  workTypes: Array<'По шаблону' | 'Сервисные'>;
  /** Почему назначенный наладчик не может начать или продолжить доработку (или null). */
  blocker: SessionBlocker | null;
}

const blockerMatches = (b: unknown) =>
  b === null ||
  (shape(b, ['code', 'message', 'resolver']) &&
    text(b.code) &&
    text(b.message) &&
    shape(b.resolver, ['roles', 'label', 'action']) &&
    Array.isArray((b.resolver as Rec).roles) &&
    text((b.resolver as Rec).label));

export function returnViewMatches(
  v: unknown,
  request: { objectId?: unknown; rowId?: unknown },
  session: { role?: unknown },
) {
  if (
    !shape(v, ['objectId', 'rowId', 'revision', 'canReturn', 'active']) ||
    !text(v.objectId) ||
    !text(v.rowId) ||
    v.objectId !== request.objectId ||
    v.rowId !== request.rowId ||
    !Number.isSafeInteger(v.revision) ||
    (v.revision as number) < 0 ||
    !['admin', 'engineer', 'rp', 'tech'].includes(session.role as string) ||
    typeof v.canReturn !== 'boolean'
  )
    return false;
  if (
    v.canReturn &&
    (!['admin', 'rp', 'engineer'].includes(session.role as string) || v.active !== null)
  )
    return false;
  const a = v.active;
  return (
    a === null ||
    (shape(a, [
      'id',
      'basis',
      'author',
      'at',
      'state',
      'canCancel',
      'canPerform',
      'canPause',
      'workList',
      'workTypes',
      'blocker',
    ]) &&
      blockerMatches(a.blocker) &&
      [a.id, a.author, a.at].every(text) &&
      // Без основания доработку выполнять нельзя: это блокировка, а не пустая строка в шапке.
      (text(a.basis) ||
        (a.basis === '' && (a.blocker as Rec | null)?.code === 'WORK_REASON_REQUIRED')) &&
      Number.isFinite(Date.parse(a.at as string)) &&
      ['Назначена', 'В работе', 'Пауза'].includes(a.state as string) &&
      [a.canCancel, a.canPerform, a.canPause].every((value) => typeof value === 'boolean') &&
      typeof a.workList === 'string' &&
      Array.isArray(a.workTypes) &&
      a.workTypes.every((t: unknown) => ['По шаблону', 'Сервисные'].includes(t as string)))
  );
}
