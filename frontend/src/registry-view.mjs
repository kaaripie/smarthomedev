export const templateStates = {
  none: 'Не назначен',
  applied: 'Применён',
  decision: 'Требуется решение инженера',
  rework: 'Назначена доработка',
  keep: 'Оставлена прежняя версия',
  replacement: 'Назначена замена шаблона',
  frozen: 'Зафиксирован у жителя',
};

export function templateStateOf(row) {
  const valid = Boolean(row.tpl && row.version && row.templateLabel !== 'Не назначен');
  const key = !valid ? 'none' : row.resident ? 'frozen' : 'applied';
  return { key, label: templateStates[key] };
}

export function normalizeSearch(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('ru-RU')
    .replace(/ё/g, 'е')
    .replace(/[\p{P}\p{Z}\s]+/gu, ' ')
    .trim();
}

export function attentionReasons(row) {
  const reasons = [];
  if (row.problem) reasons.push(row.problem);
  if (row.pending) reasons.push('Ожидает безопасной остановки');
  for (const [key, failure] of Object.entries(row.workflow?.failures || {})) {
    reasons.push(`Не пройдена проверка ${key}: ${failure?.detail || 'Нет описания'}`);
  }
  return reasons;
}

export function filterRegistryRows(
  rows,
  { query = '', status = 'all', tpl = 'all', worker = 'all', templateState = 'all' } = {},
) {
  const needle = normalizeSearch(query);
  return rows.filter((row) => {
    const state = templateStateOf(row);
    const text = normalizeSearch(
      [
        row.number,
        row.floor,
        row.section,
        row.additional,
        row.externalId,
        row.templateLabel,
        row.version && `v${row.version}`,
        state.label,
        row.workerLabel,
        row.kitLabel,
        row.deliveryLabel,
        row.service ? 'Сервис' : '',
        row.rework ? 'Доработка' : '',
        ...attentionReasons(row),
      ].join(' '),
    );
    const statusMatches =
      status === 'all' ||
      status === row.kitKey ||
      (status === 'service' && Boolean(row.service || row.rework)) ||
      (status === 'attention' && attentionReasons(row).length > 0);
    return (
      text.includes(needle) &&
      statusMatches &&
      (tpl === 'all' || (tpl === 'none' ? state.key === 'none' : tpl === row.tpl)) &&
      (worker === 'all' || (worker === 'none' ? !row.worker : worker === row.worker)) &&
      (templateState === 'all' || templateState === state.key)
    );
  });
}
