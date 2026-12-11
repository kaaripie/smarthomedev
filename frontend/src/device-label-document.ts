// Пара наклеек 8×6 мм конечного прибора: только жирный код позиции (как head-label-document.ts).
// Одна наклейка на прибор, вторая на слот коробки. Для многоканального прибора — одна пара на прибор.
const CODE = /^[A-Za-z]{1,4}[1-9]\d{0,3}$/;

export function createDeviceLabelHtml(code: string) {
  if (!CODE.test(code)) throw new Error('Некорректный код позиции');
  const fontSize = Math.min(34, Math.floor(68 / (code.length * 0.85)));
  const label = `<div class="label"><svg xmlns="http://www.w3.org/2000/svg"
width="8mm" height="6mm" viewBox="0 0 80 60"><text x="40" y="30"
text-anchor="middle" dominant-baseline="central" font-family="Arial, sans-serif"
font-weight="700" font-size="${fontSize}" fill="black">${code}</text></svg></div>`;
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Наклейки ${code}</title>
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
}
