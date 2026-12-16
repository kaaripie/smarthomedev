import { CabinetDisclosure } from '../CabinetData.jsx';
import React from 'react';
import { BodyS } from '@salutejs/sdds-serv';
import { personName } from './kit-document.ts';
import { formatCompactDate } from '../cabinet-dates.ts';
import { assemblyFinishView } from './projection.ts';

/** «ФИО · дата и время по Москве» (flowStamp): одинаково в живой карточке и только для чтения. */
export function stampText(registry, item) {
  if (!item?.at) return '';
  return personName(registry, item.by) + ' · ' + formatCompactDate(item.at);
}

/**
 * Проекция области для UI. Только чтение: правила считает та же функция, что и команды API.
 * capability запуска сценария: в демо — эмуляция. В HTTP — только то, что явно объявил сервер ЛК
 * (registry.finishCapabilities.scenarioRun === 'real'); иначе 'unavailable' — возможность УД
 * не подтверждена, строка не может стать успешной без реального запуска.
 */
export function finishView(model, apartment, actorId, flow) {
  const declared = model.registry?.finishCapabilities?.scenarioRun;
  const capabilities = {
    scenarioRun: model.isDemo ? 'emulated' : declared === 'real' ? 'real' : 'unavailable',
  };
  const view = assemblyFinishView(model.registry, apartment, actorId, flow, capabilities);
  const { stages, finishControls: rules } = model.workspace;
  if (!view.tests || !view.packing) return view;
  return {
    ...view,
    reason: stages[model.stage].blockers[model.stage === 'tests' ? 'checkKit' : 'packKit'] || '',
    tests: {
      ...view.tests,
      active: stages.tests.allowedActions.includes('checkKit'),
      canRepeat: stages.tests.allowedActions.includes('repeatFinalChecks'),
      rows: view.tests.rows.map((row) => {
        const rule = rules?.rows.find((r) => r.key === row.key);
        return {
          ...row,
          allowed: rule?.allowed === true,
          requirementMet: rule?.requirementMet === true,
        };
      }),
    },
    packing: {
      ...view.packing,
      active: stages.packing.allowedActions.includes('packKit'),
      enabled: rules?.flags || {},
      windows: Object.fromEntries(
        Object.entries(view.packing.windows).map(([k, v]) => [
          k,
          { ...v, open: rules?.photos[k] === true },
        ]),
      ),
    },
  };
}

/** Базовая часть команды: ревизия и контекст, по которым пользователь видел экран. */
export function commandBase({ role, actorId, apartment, model, view }) {
  return {
    role,
    actorId,
    rowId: apartment.id,
    expectedRevision: model.registry.revision,
    contextToken: view.contextToken,
  };
}

export function Stamp({ registry, item }) {
  const text = stampText(registry, item);
  return text ? <small className="finish-stamp">{text}</small> : null;
}

export function Blockers({ blockers, done }) {
  return (
    <section className="finish-next" aria-label="Завершение этапа">
      <h3>{done ? 'Этап завершён' : 'Этап завершится автоматически'}</h3>
      {!done && blockers.length > 0 && (
        <CabinetDisclosure title={<>Осталось выполнить: {blockers.length}</>}>
          <ul>
            {blockers.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </CabinetDisclosure>
      )}
    </section>
  );
}

export function Reason({ text }) {
  if (/^Этап (?:проверки|проверок|упаковки) сейчас недоступен[.!]?$/iu.test(text?.trim() || '')) {
    return null;
  }
  return text ? <BodyS className="finish-reason">{text}</BodyS> : null;
}
