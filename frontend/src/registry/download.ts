import { XLSX_MIME } from './xlsx.ts';

// Сохранение файла в браузере — как download() в v8.12.
export function downloadBytes(
  filename: string,
  bytes: Uint8Array<ArrayBuffer>,
  type = XLSX_MIME,
  doc = globalThis.document,
) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = doc.createElement('a');
  link.href = url;
  link.download = filename;
  doc.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
