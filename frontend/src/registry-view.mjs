import { templateStates } from './template-versions.mjs';

export { templateStates };

export function templateStateOf(row) {
  if (row.templateState && Object.hasOwn(templateStates, row.templateState.key)) {
    return row.templateState;
  }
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
  const state = templateStateOf(row);
  if (['decision', 'rework', 'replacement'].includes(state.key)) {
    reasons.push(state.label);
  }
  for (const [key, failure] of Object.entries(row.workflow?.failures || {})) {
    reasons.push(`Не пройдена проверка ${key}: ${failure?.detail || 'Нет описания'}`);
  }
  return reasons;
}

export function filterRegistryRows(
  rows,
  {
    query = '',
    status = 'all',
    tpl = 'all',
    worker = 'all',
    templateState = 'all',
    searchExtra = () => '',
  } = {},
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
        row.rework || row.manualReturnActive ? 'Доработка' : '',
        ...attentionReasons(row),
        searchExtra(row),
      ].join(' '),
    );
    // Внешний реестр (dev/manager): готовое серверное значение фильтра (kitFilter).
    const statusMatches =
      status === 'all' ||
      (row.kitFilter !== undefined
        ? status === row.kitFilter
        : status === row.kitKey ||
          (status === 'service' && Boolean(row.service || row.rework || row.manualReturnActive)) ||
          (status === 'attention' && attentionReasons(row).length > 0));
    const assignedWorker =
      row.service && typeof row.service === 'object'
        ? row.service.worker
        : row.workCase?.kind === 'service'
          ? (row.workCase.workerId ?? row.workCase.worker)
          : row.worker;
    return (
      text.includes(needle) &&
      statusMatches &&
      (tpl === 'all' || (tpl === 'none' ? state.key === 'none' : tpl === row.tpl)) &&
      (worker === 'all' || (worker === 'none' ? !assignedWorker : worker === assignedWorker)) &&
      (templateState === 'all' || templateState === state.key)
    );
  });
}

// Значение из onChange SDDS Select для фильтров реестра. Повторный клик по уже выбранному
// пункту в SDDS (mode="default") присылает '' — «снять выбор»; в v8.12 у <select> так
// нельзя, выбранное значение остаётся. Принимаем только значение из списка вариантов,
// иначе undefined (значение фильтра не меняется).
export function pickedOption(args, options) {
  const value = args.find((item) => typeof item === 'string');
  return options.some((option) => option.value === value) ? value : undefined;
}

// Сведение двух серверных проекций одного scope (реестр и обзор приглашений) после UC-20 и
// действий соседнего окна. Архивный статус берётся из перечитанного ответа сервера, не
// угадывается. sharedLedger — подтверждённый общий счётчик: в демо getRegistry().revision и
// getInvitationOverview().revision — один state.revision ЛК, и отстающую проекцию определяем
// сравнением. Без такой гарантии (HTTP) числа разных endpoints не сравниваются: реестр
// перечитывается по событию — ревизия обзора изменилась с прошлого наблюдения.
// seen хранит, для какой ревизии перечитывание уже запрошено, — повтора для той же цели нет,
// и расхождение, которое чтение не устраняет, не превращается в цикл запросов.
export function projectionLag(registryRevision, overviewRevision, seen = {}, sharedLedger) {
  const safe = Number.isSafeInteger;
  if (!safe(overviewRevision)) return null;
  if (!sharedLedger) {
    return safe(seen.overviewSeen) && overviewRevision !== seen.overviewSeen ? 'registry' : null;
  }
  if (!safe(registryRevision)) return null;
  if (overviewRevision > registryRevision && seen.registry !== overviewRevision) {
    return 'registry';
  }
  if (registryRevision > overviewRevision && seen.overview !== registryRevision) {
    return 'overview';
  }
  return null;
}
