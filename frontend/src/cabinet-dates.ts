const dateParts: Intl.DateTimeFormatOptions = {
  timeZone: 'Europe/Moscow',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
};
const calendar = new Intl.DateTimeFormat('ru-RU', dateParts);
const clock = new Intl.DateTimeFormat('ru-RU', {
  ...dateParts,
  hour: '2-digit',
  minute: '2-digit',
});

function format(value: unknown, formatter: Intl.DateTimeFormat, suffix = '') {
  const date = value ? new Date(value as string | number | Date) : null;
  return date && !Number.isNaN(date.getTime())
    ? formatter.format(date) + suffix
    : 'Не зафиксировано';
}

export const formatCalendarDate = (value: unknown) => format(value, calendar);
export const formatCompactDate = (value: unknown) => format(value, clock, ' МСК');
