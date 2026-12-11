import type { Row } from '../types/domain.ts';
// Пятидневка РФ. Исключения из обычной недели (включая рабочие субботы).
// По открытым годовым календарям PPT.ru, https://ppt.ru/ipb/procalendar,
// CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/); формат сокращён до переносов.
const exceptions = Object.fromEntries(
  Object.entries({
    2025: '01-01 01-02 01-03 01-06 01-07 01-08 05-01 05-02 05-08 05-09 06-12 06-13 11-01 11-03 11-04 12-31',
    2026: '01-01 01-02 01-05 01-06 01-07 01-08 01-09 02-23 03-09 05-01 05-11 06-12 11-04 12-31',
    2027: '01-01 01-04 01-05 01-06 01-07 01-08 02-20 02-22 02-23 03-08 05-03 05-10 06-14 11-04 11-05 12-31',
  }).map(([year, days]) => [year, new Set(days.split(' '))]),
);
const day = 86400000;
export function longPauseDeadline(row: Row) {
  const event = Array.isArray(row.workSessionHistory) ? row.workSessionHistory.at(-1) : undefined;
  const start = Date.parse(
    (row.pauseStartedAt || (event?.action === 'pause' ? event.at : '')) as string,
  );
  if (!Number.isFinite(start)) return null;
  for (let count = 0, t = start + day; ; t += day) {
    const msk = new Date(t + 3 * 3600000);
    const calendar = exceptions[msk.getUTCFullYear()];
    if (!calendar) return null;
    const weekday = ![0, 6].includes(msk.getUTCDay());
    if (weekday !== calendar.has(msk.toISOString().slice(5, 10)) && ++count === 5)
      return new Date(t).toISOString();
  }
}
