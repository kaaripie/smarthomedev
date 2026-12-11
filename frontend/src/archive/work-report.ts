import { workColumns } from './work-records.ts';
import { xlsxBytes } from '../registry/xlsx.ts';

/** Записи архива работ: значения колонок workColumns по ключу. */
export function workArchiveBytes(
  records: Array<Partial<Record<keyof typeof workColumns, unknown>>>,
) {
  const keys = Object.keys(workColumns);
  return xlsxBytes([
    {
      name: 'Архив работ',
      rows: [
        Object.values(workColumns),
        ...records.map((r) => keys.map((k) => r[k as keyof typeof workColumns])),
      ],
      textColumns: keys.map((_, i) => i),
    },
  ]);
}
