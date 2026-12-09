const dateParts = { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' };
const calendar = new Intl.DateTimeFormat('ru-RU', dateParts);
const clock = new Intl.DateTimeFormat('ru-RU', {
  ...dateParts,
  hour: '2-digit',
  minute: '2-digit',
});

function format(value, formatter, suffix = '') {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? formatter.format(date) + suffix
    : 'Не зафиксировано';
}

export const formatCalendarDate = (value) => format(value, calendar);
export const formatCompactDate = (value) => format(value, clock, ' МСК');
