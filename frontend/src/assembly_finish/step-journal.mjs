import { STEP_TITLES } from './packing.mjs';

const titles = { ...STEP_TITLES, packing: 'Упаковка' };
const has = (map) => Object.keys(map || {}).length > 0;

export function journalStep(row, step, { actorId, at, revision }, reason = '') {
  const text = reason
    ? `Сброшен этап «${titles[step]}»: ${reason}`
    : `Этап завершён: ${titles[step]}`;
  (row.finishJournal ??= []).push({
    key: (reason ? 'reset-' : 'step-') + step,
    text,
    by: actorId,
    at,
    revision,
  });
}

// Сравниваем только свидетельства работы, не состояние квартиры и не снимок готовности.
// Значения: 0 — пусто, 1 — есть промежуточный результат, 2 — этап подтверждён.
function progress(row) {
  const p = row.packing;
  const f = row.finalChecks?.results;
  return {
    prep: Number(Boolean(row.assemblyStart)),
    heads:
      row.headStageHistory?.at(-1)?.to === 'devices'
        ? 2
        : Number(has(row.headBindings) || has(row.headCheckResults)),
    devices:
      row.deviceStageHistory?.at(-1)?.to === 'tests'
        ? 2
        : Number(has(row.deviceBindings) || has(row.deviceChecks)),
    tests:
      row.finalChecks &&
      (!row.phase || row.phase === 'packing') &&
      row.finishHistory?.at(-1)?.to !== 'tests' &&
      row.finishHistory?.some((h) => h.to === 'packing')
        ? 2
        : Number(
            Boolean(
              f?.finalCount || f?.routerOff || has(f?.checks) || has(f?.runs) || has(f?.failures),
            ),
          ),
    packing: p?.done
      ? 2
      : Number(
          Boolean(
            has(p?.checks) ||
              has(p?.photos?.devices) ||
              p?.photos?.box ||
              p?.photos?.sealed ||
              p?.artifacts?.document ||
              p?.artifacts?.sealPdf,
          ),
        ),
  };
}

// Вызывается до/после изменения в одной команде. Явная замена экземпляра —
// сброс его этапа, даже если на том же этапе остались результаты других позиций.
export function trackStepResets(row) {
  const before = progress(row);
  return (ctx, reason, explicitStep) => {
    const after = progress(row);
    for (const step of Object.keys(titles)) {
      if (before[step] > after[step] || step === explicitStep) journalStep(row, step, ctx, reason);
    }
  };
}
