import { workColumns } from './work-records.mjs';
import { xlsxBytes } from '../registry/xlsx.mjs';

export function workArchiveBytes(records) {
  const keys = Object.keys(workColumns);
  return xlsxBytes([
    {
      name: 'Архив работ',
      rows: [Object.values(workColumns), ...records.map((r) => keys.map((k) => r[k]))],
      textColumns: keys.map((_, i) => i),
    },
  ]);
}
