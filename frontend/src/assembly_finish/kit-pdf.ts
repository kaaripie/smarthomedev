import type { KitDocument, SealModel } from './kit-document.ts';
// Отрисовка документов упаковки в браузере: canvas → JPEG → PDF (без внешних библиотек).
// Содержимое приходит из API (kit-document.ts); здесь только вёрстка, как в прототипе
// (packingSeal, packingPainter, packingPDF, sealPdfBlob). Исправлено по сравнению с эталоном:
// строка текста рисуется ниже текущей позиции, поэтому «Итого…» не наезжает на таблицу.

type PageSize = [number, number];
/** Страница PDF: JPEG и его размер в пикселях. */
export interface PdfPage {
  width: number;
  height: number;
  jpeg: Uint8Array<ArrayBuffer>;
}
/** Измерение ширины строки текущим шрифтом. */
type Measure = (text: string) => number;

const A4: PageSize = [595.28, 841.89];
const SEAL_WIDTH_PT = 283.46; // 100 мм

/**
 * Минимальный PDF 1.4: по странице на изображение JPEG. pages: [{ width, height, jpeg: Uint8Array }].
 * pageSize — [w, h] в пунктах. Чистая функция: возвращает массив фрагментов (строки и байты).
 */
export function pdfChunks(pages: PdfPage[], pageSize: PageSize = A4) {
  const encoder = new TextEncoder();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const offsets = [0];
  let size = 0;
  const put = (v: string | Uint8Array<ArrayBuffer>) => {
    const b = typeof v === 'string' ? encoder.encode(v) : v;
    chunks.push(b);
    size += b.length;
  };
  const obj = (n: number, body: string) => {
    offsets[n] = size;
    put(n + ' 0 obj\n');
    put(body);
    put('\nendobj\n');
  };
  put('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(
    2,
    '<< /Type /Pages /Count ' +
      pages.length +
      ' /Kids [' +
      pages.map((_, i) => 3 + i * 3 + ' 0 R').join(' ') +
      '] >>',
  );
  pages.forEach((p, i) => {
    const page = 3 + i * 3;
    const img = page + 1;
    const content = page + 2;
    const cmd = 'q ' + pageSize[0] + ' 0 0 ' + pageSize[1] + ' 0 0 cm /Im0 Do Q';
    obj(
      page,
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' +
        pageSize[0] +
        ' ' +
        pageSize[1] +
        '] /Resources << /XObject << /Im0 ' +
        img +
        ' 0 R >> >> /Contents ' +
        content +
        ' 0 R >>',
    );
    offsets[img] = size;
    put(
      img +
        ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' +
        p.width +
        ' /Height ' +
        p.height +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' +
        p.jpeg.length +
        ' >>\nstream\n',
    );
    put(p.jpeg);
    put('\nendstream\nendobj\n');
    obj(
      content,
      '<< /Length ' + encoder.encode(cmd).length + ' >>\nstream\n' + cmd + '\nendstream',
    );
  });
  const start = size;
  put('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
  for (let n = 1; n < offsets.length; n++)
    put(String(offsets[n]).padStart(10, '0') + ' 00000 n \n');
  put('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF');
  return chunks;
}

/** Высота страницы пломбы в пунктах при ширине 100 мм. */
export const sealPageSize = (width: number, height: number): PageSize => [
  SEAL_WIDTH_PT,
  Math.round(((SEAL_WIDTH_PT * height) / width) * 100) / 100,
];

/** Перенос по символам (как packingSeal) — для строк пломбы. */
export function wrapChars(text: string, measure: Measure, max: number) {
  const rows: string[] = [];
  let buf = '';
  for (const ch of String(text)) {
    if (measure(buf + ch) > max) {
      rows.push(buf);
      buf = '';
    }
    buf += ch;
  }
  rows.push(buf);
  return rows;
}

/** Перенос по словам (packingPainter.line). */
export function wrapWords(text: string, measure: Measure, max: number) {
  const rows: string[] = [];
  let buf = '';
  for (const word of String(text).split(/\s+/)) {
    if (measure(buf + word) > max && buf) {
      rows.push(buf);
      buf = '';
    }
    buf += word + ' ';
  }
  rows.push(buf);
  return rows;
}

const jpegBytes = (canvas: HTMLCanvasElement, quality: number) =>
  Uint8Array.from(atob(canvas.toDataURL('image/jpeg', quality).split(',')[1]), (c) =>
    c.charCodeAt(0),
  );

const toBlob = (canvases: HTMLCanvasElement[], pageSize: PageSize, quality: number) =>
  new Blob(
    pdfChunks(
      canvases.map((c) => ({ width: c.width, height: c.height, jpeg: jpegBytes(c, quality) })),
      pageSize,
    ),
    { type: 'application/pdf' },
  );

/** Пломба: canvas 1200 px (packingSeal). */
// Контекст 2d нового canvas в браузере есть всегда.
const context2d = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!;

export function paintSeal(seal: Pick<SealModel, 'title' | 'lines'>, doc: Document = document) {
  const c = doc.createElement('canvas');
  c.width = 1200;
  let x = context2d(c);
  x.font = '28px Arial';
  const rows = seal.lines.flatMap((line) => wrapChars(line, (s) => x.measureText(s).width, 1100));
  c.height = 110 + rows.length * 38 + 25;
  x = context2d(c);
  x.fillStyle = '#fff';
  x.fillRect(0, 0, c.width, c.height);
  x.strokeStyle = '#111';
  x.lineWidth = 3;
  x.strokeRect(10, 10, 1180, c.height - 20);
  x.fillStyle = '#111';
  x.font = 'bold 38px Arial';
  x.fillText(seal.title, 38, 64);
  x.font = '28px Arial';
  rows.forEach((row, i) => x.fillText(row, 38, 110 + i * 38));
  return c;
}

export function sealPdfBlob(seal: Pick<SealModel, 'title' | 'lines'>, doc: Document = document) {
  const c = paintSeal(seal, doc);
  return toBlob([c], sealPageSize(c.width, c.height), 0.98);
}

function painter(title: string, subtitle: string, doc: Document) {
  const pages: HTMLCanvasElement[] = [];
  // Первая страница создаётся до возврата painter (page() ниже): ctx и y всегда заданы.
  let ctx!: CanvasRenderingContext2D;
  let y!: number;
  const font = (size: number, bold: boolean) => (bold ? 'bold ' : '') + size + 'px Arial';
  function page() {
    const c = doc.createElement('canvas');
    c.width = 1240;
    c.height = 1754;
    ctx = context2d(c);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 1240, 1754);
    ctx.fillStyle = '#15191e';
    ctx.font = 'bold 30px Arial';
    ctx.fillText(title, 65, 65);
    ctx.font = '18px Arial';
    ctx.fillText(subtitle, 65, 99);
    pages.push(c);
    y = 120;
  }
  function line(text: string, size = 22, bold = false) {
    ctx.font = font(size, bold);
    for (const row of wrapWords(text, (s) => ctx.measureText(s).width, 1100)) {
      if (y + size + 12 > 1645) page();
      ctx.font = font(size, bold);
      ctx.fillStyle = '#15191e';
      ctx.fillText(row, 65, y + size);
      y += size + 11;
    }
  }
  function table(headers: string[], rows: string[][], widths: number[]) {
    const wrapped = (text: string, width: number) => {
      ctx.font = '19px Arial';
      const lines: string[] = [];
      let buf = '';
      for (const ch of String(text ?? '—')) {
        if (ch === '\n' || ctx.measureText(buf + ch).width > width - 18) {
          lines.push(buf);
          buf = '';
          if (ch === '\n') continue;
        }
        buf += ch;
      }
      lines.push(buf);
      return lines;
    };
    function row(vals: string[], header = false) {
      const lines = vals.map((v, i) => wrapped(v, widths[i]));
      const height = Math.max(...lines.map((v) => v.length)) * 25 + 16;
      if (y + height > 1645) {
        page();
        if (!header) row(headers, true);
      }
      let left = 65;
      for (let i = 0; i < vals.length; i++) {
        ctx.fillStyle = header ? '#eef1f5' : '#fff';
        ctx.fillRect(left, y, widths[i], height);
        ctx.strokeStyle = '#9da5ae';
        ctx.lineWidth = 1;
        ctx.strokeRect(left, y, widths[i], height);
        ctx.fillStyle = '#15191e';
        ctx.font = (header ? 'bold ' : '') + '19px Arial';
        lines[i].forEach((l, n) => ctx.fillText(l, left + 8, y + 26 + n * 25));
        left += widths[i];
      }
      y += height;
    }
    row(headers, true);
    rows.forEach((v) => row(v));
    y += 16;
  }
  page();
  return {
    pages,
    line,
    table,
    page,
    gap: (v = 12) => {
      y += v;
    },
    get ctx() {
      return ctx;
    },
    get y() {
      return y;
    },
    set y(v: number) {
      y = v;
    },
    finish(now = new Date()) {
      pages.forEach((c, i) => {
        const x = context2d(c);
        x.fillStyle = '#606a76';
        x.font = '18px Arial';
        x.fillText(
          'Сформировано ' +
            now.toLocaleString('ru-RU') +
            ' · стр. ' +
            (i + 1) +
            ' / ' +
            pages.length,
          65,
          1710,
        );
      });
    },
  };
}

function loadImage(src: string, doc: Document) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new (doc.defaultView || window).Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(Error('Не удалось загрузить план квартиры'));
    img.src = src;
  });
}

/** PDF квартиры A4 из kitDocumentModel. */
export async function kitDocumentPdfBlob(
  m: KitDocument,
  doc: Document = document,
  generatedAt = new Date(),
) {
  const p = painter(m.title, m.subtitle, doc);
  m.meta.forEach((v) => p.line(v));
  p.gap();
  p.line(m.composition.heading, 26, true);
  p.table(m.composition.headers, m.composition.rows, m.composition.widths);
  p.line(m.composition.total, 24, true);
  p.line(m.composition.note);
  p.page();
  p.line(m.layout.heading, 26, true);
  p.line(m.layout.revision, 20);
  if (m.layout.demoNote) p.line(m.layout.demoNote, 20, true);
  const W = 1100;
  const H = 733;
  let top = p.y + 8;
  if (top + H > 1640) {
    p.page();
    top = p.y;
  }
  const x = p.ctx;
  if (m.layout.image) {
    const img = await loadImage(m.layout.image, doc);
    const k = Math.min(W / img.width, H / img.height);
    x.drawImage(
      img,
      65 + (W - img.width * k) / 2,
      top + (H - img.height * k) / 2,
      img.width * k,
      img.height * k,
    );
  } else {
    x.strokeStyle = '#9ba5b1';
    x.lineWidth = 5;
    x.strokeRect(65 + (W * 50) / 700, top + (H * 40) / 470, (W * 600) / 700, (H * 390) / 470);
    x.beginPath();
    for (const [x1, y1, x2, y2] of [
      [50, 295, 335, 295],
      [335, 295, 335, 430],
      [335, 40, 335, 240],
      [335, 240, 650, 240],
      [490, 240, 490, 430],
    ]) {
      x.moveTo(65 + (W * x1) / 700, top + (H * y1) / 470);
      x.lineTo(65 + (W * x2) / 700, top + (H * y2) / 470);
    }
    x.stroke();
  }
  for (const pin of m.layout.pins) {
    const xx = 65 + (W * pin.x) / 100;
    const yy = top + (H * pin.y) / 100;
    const sz = { S: 15, M: 20, L: 26 }[m.layout.pinSize] || 20;
    const bh = Math.round(sz * 1.4);
    x.font = 'bold ' + sz + 'px Arial';
    const tw = x.measureText(pin.code).width;
    x.fillStyle = '#fff';
    x.fillRect(xx - tw / 2 - 5, yy - Math.round(bh * 0.6), tw + 10, bh);
    x.fillStyle = '#111';
    x.fillText(pin.code, xx - tw / 2, yy + Math.round(sz * 0.2));
  }
  p.y = top + H + 35;
  if (m.layout.missing.length)
    p.line(
      'Нет отметок на плане: ' + m.layout.missing.join(', ') + '. Уточните размещение у инженера.',
      20,
      true,
    );
  if (m.layout.notes.length) {
    p.gap();
    p.line(m.layout.notesHeading, 24, true);
    for (const note of m.layout.notes) {
      p.line(note.heading, 21, true);
      for (const row of note.lines) p.line(row, 20);
    }
  }
  p.page();
  p.line(m.codes.heading, 26, true);
  p.table(m.codes.headers, m.codes.rows, m.codes.widths);
  p.gap();
  p.line(m.procedure.heading, 26, true);
  m.procedure.lines.forEach((v) => p.line(v, 21));
  p.finish(generatedAt);
  return toBlob(p.pages, A4, 0.94);
}

/** Скачать Blob под именем файла. */
export function downloadBlob(blob: Blob, fileName: string, doc: Document = document) {
  const url = URL.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** Открыть PDF в новой вкладке для штатной печати. Вкладку открывать синхронно по клику. */
export function openBlob(tab: Window, blob: Blob) {
  const url = URL.createObjectURL(blob);
  tab.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 300000);
}
