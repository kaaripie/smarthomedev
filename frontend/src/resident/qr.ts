/*! QR encoder: qrcode-generator 2.0.4 — https://github.com/kazuhikoarase/qrcode-generator
 * (vendored unmodified in frontend/src/vendor/qrcode-generator). License text:
 *
 * MIT License
 *
 * Copyright (c) 2009 Kazuhiko Arase
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
// QR-код ссылки приглашения и ссылки получения дома. Кодирование — сторонняя библиотека без
// изменений (vendor/qrcode-generator, MIT); здесь только параметры и отрисовка. Всё локально:
// ни ссылка, ни токен никуда не отправляются и не логируются.
import qrcode from '../vendor/qrcode-generator/qrcode.mjs';
import { stringToBytes as utf8Bytes } from '../vendor/qrcode-generator/qrcode_UTF8.mjs';

// Байтовый режим в UTF-8 (по умолчанию библиотека берёт младший байт символа).
qrcode.stringToBytes = utf8Bytes;

// Уровень коррекции M; ссылка ЛК укладывается в версию 10 (57×57). Длиннее — ошибка вызова,
// а не «мелкий» нечитаемый код на печатной карточке.
const MAX_VERSION = 10;

export function qrMatrix(text: string) {
  const value = String(text);
  if (!value) throw new Error('QR: пустые данные');
  const code = qrcode(0, 'M');
  code.addData(value, 'Byte');
  try {
    code.make();
  } catch {
    throw new Error('QR: данные не помещаются');
  }
  const size = code.getModuleCount();
  const version = (size - 17) / 4;
  if (version > MAX_VERSION) throw new Error('QR: данные не помещаются');
  const modules = Array.from({ length: size }, (_, row) =>
    Array.from({ length: size }, (_, col) => code.isDark(row, col)),
  );
  return { modules, size, version };
}

// Рисует матрицу в прямоугольник ctx: светлая подложка с тихой зоной `margin` модулей,
// тёмные модули — целым числом пикселей. Возвращает фактический размер стороны.
/** Холст для отрисовки QR: заливка прямоугольниками. */
export type QrCanvas = { fillStyle: CanvasRenderingContext2D['fillStyle'] } & Pick<
  CanvasRenderingContext2D,
  'fillRect'
>;
export type QrMatrix = Pick<ReturnType<typeof qrMatrix>, 'modules' | 'size'>;

export function paintQr(
  ctx: QrCanvas,
  matrix: QrMatrix,
  {
    x = 0,
    y = 0,
    side,
    margin = 4,
    dark,
    light = '#ffffff',
  }: { x?: number; y?: number; side: number; margin?: number; dark: string; light?: string },
) {
  const span = matrix.size + margin * 2;
  const unit = Math.max(1, Math.floor(side / span));
  const total = unit * span;
  ctx.fillStyle = light;
  ctx.fillRect(x, y, total, total);
  ctx.fillStyle = dark;
  matrix.modules.forEach((line, row) => {
    let start = -1;
    for (let col = 0; col <= matrix.size; col++) {
      const on = col < matrix.size && line[col];
      if (on && start < 0) start = col;
      if (!on && start >= 0) {
        ctx.fillRect(
          x + (margin + start) * unit,
          y + (margin + row) * unit,
          (col - start) * unit,
          unit,
        );
        start = -1;
      }
    }
  });
  return total;
}

// Картинка QR для страницы жителя (ссылка получения дома). Только в браузере.
export function qrDataUrl(text: string, { unit = 6, margin = 4, dark = '#1b1b1b' } = {}) {
  const matrix = qrMatrix(text);
  const side = (matrix.size + margin * 2) * unit;
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side;
  // Контекст 2d нового canvas в браузере есть всегда.
  paintQr(canvas.getContext('2d')!, matrix, { side, margin, dark });
  return canvas.toDataURL('image/png');
}
