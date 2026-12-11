// Чтение первого листа книги .xlsx — перенос readXlsxZip/inflateRaw/xlsxRows из v8.12
// с теми же пределами и текстами ошибок.
import { crc32 } from './xlsx.ts';
import { parseXML, xmlElements } from './xml.ts';

const MB = 1024 * 1024;
export const IMPORT_ROW_LIMIT = 20000;
const unutf8 = new TextDecoder('utf-8');
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export async function inflateRaw(bytes: Uint8Array<ArrayBuffer>, limit: number) {
  const reader = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
    .getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new Error('Превышен допустимый объём данных');
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export async function readXlsxZip(buffer: ArrayBuffer | Uint8Array<ArrayBuffer>) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--)
    if (v.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  if (end < 0) throw new Error('Файл не является корректной книгой .xlsx');
  const count = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  const files = new Map<string, string>();
  let total = 0;
  if (count > 1000) throw new Error('Слишком много файлов в книге');
  for (let i = 0; i < count; i++) {
    const cen = at;
    if (at + 46 > bytes.length || v.getUint32(at, true) !== 0x02014b50)
      throw new Error('Повреждена структура книги');
    const flags = v.getUint16(at + 8, true);
    const method = v.getUint16(at + 10, true);
    const packedSize = v.getUint32(at + 20, true);
    const size = v.getUint32(at + 24, true);
    const nl = v.getUint16(at + 28, true);
    const el = v.getUint16(at + 30, true);
    const cl = v.getUint16(at + 32, true);
    const loc = v.getUint32(at + 42, true);
    const name = unutf8.decode(bytes.subarray(at + 46, at + 46 + nl));
    at += 46 + nl + el + cl;
    if (flags & 1) throw new Error('Снимите пароль с книги перед импортом');
    if (!name.endsWith('.xml') && !name.endsWith('.rels')) continue;
    if (size > 20 * MB || total + size > 40 * MB) throw new Error('Слишком большой объём данных');
    if (loc + 30 > bytes.length || v.getUint32(loc, true) !== 0x04034b50)
      throw new Error('Повреждена структура книги');
    const start = loc + 30 + v.getUint16(loc + 26, true) + v.getUint16(loc + 28, true);
    if (start + packedSize > bytes.length) throw new Error('Файл загружен не полностью');
    const packed = bytes.subarray(start, start + packedSize);
    let data;
    if (method === 0) data = packed;
    else if (method === 8) data = await inflateRaw(packed, Math.min(20 * MB, 40 * MB - total));
    else throw new Error('Пересохраните книгу в формате .xlsx');
    if (data.length !== size || crc32(data) !== v.getUint32(cen + 16, true))
      throw new Error('Повреждены данные книги');
    total += data.length;
    files.set(name.replace(/^\//, ''), unutf8.decode(data));
  }
  return files;
}

// Строки первого листа: [{ line, values }]; значения — обрезанные строки, не дальше 100-й колонки.
export async function xlsxRows(buffer: ArrayBuffer | Uint8Array<ArrayBuffer>) {
  const files = await readXlsxZip(buffer);
  const book = parseXML(files.get('xl/workbook.xml'));
  const sheet = xmlElements(book, 'sheet')[0];
  if (!sheet) throw new Error('В книге нет листов');
  const rid = sheet.getAttributeNS(REL_NS, 'id');
  const rels = parseXML(files.get('xl/_rels/workbook.xml.rels'));
  const target = xmlElements(rels, 'Relationship')
    .find((r) => r.getAttribute('Id') === rid)
    ?.getAttribute('Target');
  if (!target) throw new Error('Не найден первый лист');
  const path = (target.startsWith('/') ? target.slice(1) : 'xl/' + target)
    .split('/')
    .reduce((parts, part) => {
      if (part === '..') parts.pop();
      else if (part !== '.') parts.push(part);
      return parts;
    }, [] as string[])
    .join('/');
  const doc = parseXML(files.get(path));
  const strings = files.has('xl/sharedStrings.xml')
    ? xmlElements(parseXML(files.get('xl/sharedStrings.xml')), 'si').map((si) =>
        xmlElements(si, 't')
          .map((t) => t.textContent)
          .join(''),
      )
    : [];
  const styles: string[] = [];
  const formats = new Map<string | null, string | null>();
  if (files.has('xl/styles.xml')) {
    const sd = parseXML(files.get('xl/styles.xml'));
    for (const f of xmlElements(sd, 'numFmt'))
      formats.set(f.getAttribute('numFmtId'), f.getAttribute('formatCode'));
    const cx = xmlElements(sd, 'cellXfs')[0];
    if (cx)
      for (const xf of cx.elements) styles.push(formats.get(xf.getAttribute('numFmtId')) || '');
  }
  const out: Array<{ line: number; values: string[] }> = [];
  for (const row of xmlElements(doc, 'row')) {
    if (out.length >= IMPORT_ROW_LIMIT + 1)
      throw new Error('За один раз можно импортировать до 20 000 строк');
    const values: string[] = [];
    for (const c of xmlElements(row, 'c')) {
      const letters = c.getAttribute('r')?.match(/^[A-Z]+/i)?.[0] || 'A';
      let idx = 0;
      for (const ch of letters.toUpperCase()) idx = idx * 26 + ch.charCodeAt(0) - 64;
      if (idx > 100) continue;
      const type = c.getAttribute('t');
      const raw = xmlElements(c, 'v')[0]?.textContent || '';
      let val =
        type === 's'
          ? strings[+raw] || ''
          : type === 'inlineStr'
            ? xmlElements(c, 't')
                .map((t) => t.textContent)
                .join('')
            : raw;
      const fmt = styles[+(c.getAttribute('s') || 0)] || '';
      if (!type && /^0+$/.test(fmt) && /^\d+$/.test(val)) val = val.padStart(fmt.length, '0');
      values[idx - 1] = String(val).trim();
    }
    out.push({ line: Number(row.getAttribute('r')) || out.length + 1, values });
  }
  return out;
}
