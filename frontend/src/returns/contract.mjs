const text = (v) => typeof v === 'string' && v.trim().length > 0;
const shape = (v, keys) =>
  v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).every((key) => keys.includes(key));
export function returnViewMatches(v, request, session) {
  if (
    !shape(v, ['objectId', 'rowId', 'revision', 'canReturn', 'active']) ||
    !text(v.objectId) ||
    !text(v.rowId) ||
    v.objectId !== request.objectId ||
    v.rowId !== request.rowId ||
    !Number.isSafeInteger(v.revision) ||
    v.revision < 0 ||
    !['admin', 'engineer', 'rp', 'tech'].includes(session.role) ||
    typeof v.canReturn !== 'boolean'
  )
    return false;
  if (v.canReturn && (!['admin', 'rp', 'engineer'].includes(session.role) || v.active !== null))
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
    ]) &&
      [a.id, a.basis, a.author, a.at].every(text) &&
      Number.isFinite(Date.parse(a.at)) &&
      ['Назначена', 'В работе', 'Пауза'].includes(a.state) &&
      [a.canCancel, a.canPerform, a.canPause].every((value) => typeof value === 'boolean') &&
      typeof a.workList === 'string' &&
      Array.isArray(a.workTypes) &&
      a.workTypes.every((t) => ['По шаблону', 'Сервисные'].includes(t)))
  );
}
