function labelContextReason({ canWork, actorId, rowId, code, revision, view } = {}) {
  if (canWork !== true || !actorId || !rowId) return 'Печать доступна назначенному наладчику';
  if (!/^H[1-9]\d*$/.test(code)) return 'Некорректный код головной позиции';
  if (!Number.isSafeInteger(revision) || revision < 0) return 'Некорректная ревизия';
  if (view?.reason) return view.reason;
  if (!view?.token || view.verified !== true) return 'Сначала сверьте модель и S/N';
  return '';
}

export function createHeadLabelDraft(context) {
  const reason = labelContextReason(context);
  if (reason) throw new Error(reason);
  const { actorId, rowId, code, revision, view } = context;
  const fontSize = Math.min(34, Math.floor(68 / (code.length * 0.85)));
  const label = `<div class="label"><svg xmlns="http://www.w3.org/2000/svg"
width="8mm" height="6mm" viewBox="0 0 80 60"><text x="40" y="30"
text-anchor="middle" dominant-baseline="central" font-family="Arial, sans-serif"
font-weight="700" font-size="${fontSize}" fill="black">${code}</text></svg></div>`;
  const html = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Пара этикеток ${code}</title>
<style>
@page { size: 8mm 6mm; margin: 0; }
html, body { margin: 0; padding: 0; background: white; color: black; }
.label { width: 8mm; height: 6mm; margin: 0; padding: 0; }
svg { display: block; }
@media print { .label + .label { break-before: page; } }
</style>
</head>
<body>${label}${label}</body>
</html>`;
  return { actorId, rowId, code, revision, bindingToken: view.token, html };
}

export function isCurrentHeadLabelDraft(draft, context) {
  if (!draft || labelContextReason(context)) return false;
  return (
    draft.actorId === context.actorId &&
    draft.rowId === context.rowId &&
    draft.code === context.code &&
    draft.revision === context.revision &&
    draft.bindingToken === context.view.token
  );
}
