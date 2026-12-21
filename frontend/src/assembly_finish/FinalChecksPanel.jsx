import { ScenarioRecipe } from './ScenarioRecipe.jsx';
import { formatCompactDate } from '../cabinet-dates.ts';
import { scenarioRecipe } from './workspace-facts.ts';
import { finishKit } from './projection.ts';
import React, { useState } from 'react';
import { BodyS, Checkbox, TextArea, TextField } from '@salutejs/sdds-serv';
import { CardButton } from '../card-readonly.jsx';
import { FINAL_TEXT } from '../scenarios/texts.ts';
import { Blockers, commandBase, finishView, Reason, Stamp } from './ui-common.jsx';
import { DangerButton } from '../DangerButton.jsx';

const RUN_TEXT = {
  unavailable: 'Запуск сценария из кабинета пока недоступен: в API умного дома нет такой операции',
};

function sectionHeading(rows, i, view) {
  const row = rows[i];
  const before = rows.slice(0, i);
  if (row.section === 'additional' && !before.some((r) => r.section === 'additional'))
    return <h3 className="scenario-section-title">{FINAL_TEXT.sectionAdditional}</h3>;
  if (row.section === 'online' && !before.some((r) => r.section === 'online'))
    return <h3 className="scenario-section-title">{FINAL_TEXT.sectionOnline}</h3>;
  if (row.section === 'offline')
    return (
      <>
        {view.tests.noOnlineScenarios && (
          <p className="scenario-empty-note">{FINAL_TEXT.noOnline}</p>
        )}
        <h3 className="scenario-section-title">{FINAL_TEXT.sectionOffline}</h3>
      </>
    );
  return null;
}

/**
 * Шаг «Проверка комплекта» (UC-09). Все решения — в команде API; здесь только намерение
 * пользователя с ревизией и contextToken, по которым он видел экран.
 */
export function FinalChecksPanel({ apartment, model, actorId, role, flow }) {
  const view = finishView(model, apartment, actorId, flow);
  const kit = finishKit(model.registry, apartment);
  const [count, setCount] = useState(null);
  const [negative, setNegative] = useState(null);
  const [repeat, setRepeat] = useState(false);
  const [running, setRunning] = useState('');
  if (!view.tests) return <Reason text={view.reason} />;

  const tests = view.tests;
  const base = () => commandBase({ role, actorId, apartment, model, view });
  const run = (op) => model.runApi(op);
  const capability = view.capabilities.scenarioRun;
  const countValue = count ?? String(tests.finalCount ?? '');
  return (
    <section className="finish-card" aria-label="Проверка комплекта на стенде">
      <div className="finish-row-spread">
        <h2>Проверка комплекта на стенде</h2>
        {tests.done ? (
          <CardButton
            size="s"
            text="Повторить итоговые проверки"
            view="secondary"
            disabled={model.busy || !tests.canRepeat}
            onClick={() => setRepeat(true)}
          />
        ) : (
          <small>
            Подтверждено {tests.confirmed} из {tests.total}
          </small>
        )}
      </div>
      {repeat && (
        <section className="confirmation" aria-label="Повторить общие проверки">
          <h4>Повторить общие проверки</h4>
          <BodyS>
            Результаты общего чек-листа и подготовки упаковки будут сняты. Назначения устройств и их
            индивидуальные проверки сохранятся.
          </BodyS>
          <div className="actions">
            <DangerButton
              size="s"
              text="Снять результаты и повторить"
              disabled={model.busy}
              onClick={() => {
                setRepeat(false);
                run((api) => api.repeatFinalChecks(base()));
              }}
            />
            <CardButton size="s" text="Отмена" view="secondary" onClick={() => setRepeat(false)} />
          </div>
        </section>
      )}
      <p className="final-intro">Не снимайте комплект со стенда до завершения проверок.</p>
      {!(model.browsingStep && view.reason?.startsWith('Сначала подтвердите шаг')) && (
        <Reason text={view.reason} />
      )}
      {tests.noScenarios && <p className="muted">{FINAL_TEXT.noScenarios}</p>}
      {tests.rows.map((row, i) => {
        const recipe = kit && row.scenario ? scenarioRecipe(kit.snapshot, row.scenario) : null;
        const f = row.failure;
        // Отмеченное несоответствие – в стиле опасного действия, иначе обычная вторичная кнопка.
        const FaultButton = f ? DangerButton : CardButton;
        const yes = row.checked;
        const canConfirm = row.allowed && row.requirementMet && !f && !model.busy;
        return (
          <React.Fragment key={row.key}>
            {sectionHeading(tests.rows, i, view)}
            <div
              className={'flow-quality-item' + (yes ? ' passed' : '') + (f ? ' failed' : '')}
              data-final={row.key}
            >
              <span className="flow-quality-number">{yes ? '✓' : row.number}</span>
              <div className="flow-quality-text">
                <h3>
                  {row.name}
                  {f && <span className="flow-quality-label">Не пройдена</span>}
                </h3>
                <p className="engineer-instruction">{row.description}</p>
                {row.kind === 'count' && (
                  <div className="final-count">
                    <div className="final-count-stats">
                      <span>Физических по шаблону: {tests.counts.physicalPlanned}</span>
                      <span>Назначено приборов: {tests.counts.assigned}</span>
                      <span>Логических в интерфейсе: {tests.counts.logical}</span>
                    </div>
                    <div className="final-count-input">
                      <TextField
                        size="s"
                        labelPlacement="outer"
                        label="Физических на стенде"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        step={1}
                        value={countValue}
                        disabled={!tests.active || yes || model.busy}
                        onChange={(e) => setCount(e.target.value)}
                        onBlur={() => {
                          if (count === null || count === String(tests.finalCount ?? '')) return;
                          const value = count;
                          setCount(null);
                          run((api) => api.setFinalCount({ ...base(), value }));
                        }}
                      />
                    </div>
                  </div>
                )}
                {recipe && <ScenarioRecipe recipe={recipe} />}
                {row.run && (
                  <small className="final-run">
                    Запуск отмечен {formatCompactDate(row.run.at)}. Подтвердите результат на стенде.
                  </small>
                )}
                {row.kind === 'scenario' && capability === 'unavailable' && !yes && !row.run && (
                  <small className="finish-emulation">{RUN_TEXT[capability]}</small>
                )}
              </div>
              <div className="flow-quality-actions">
                {row.kind === 'scenario' && (
                  <CardButton
                    size="s"
                    view="secondary"
                    text={running === row.key ? 'Запускается…' : 'Запустить'}
                    disabled={
                      model.busy ||
                      capability === 'unavailable' ||
                      !row.allowed ||
                      yes ||
                      Boolean(f) ||
                      tests.routerOff
                    }
                    onClick={async () => {
                      setRunning(row.key);
                      try {
                        await run((api) => api.runFinalScenario({ ...base(), key: row.key }));
                      } finally {
                        setRunning('');
                      }
                    }}
                  />
                )}
                {row.scenario || row.engineer || row.kind === 'offline-context' ? (
                  <div className="scenario-confirm">
                    <Checkbox
                      label={
                        row.kind === 'offline-context'
                          ? row.confirm
                          : row.engineer
                            ? FINAL_TEXT.confirmEngineer
                            : FINAL_TEXT.confirmScenario
                      }
                      checked={yes}
                      disabled={!canConfirm}
                      onChange={() =>
                        run((api) => api.setFinalCheck({ ...base(), key: row.key, value: !yes }))
                      }
                    />
                    {yes && <Stamp registry={model.registry} item={row.confirmation} />}
                  </div>
                ) : (
                  <div className="scenario-confirm">
                    <CardButton
                      size="s"
                      text={yes ? '✓ Подтверждено' : 'Подтвердить'}
                      view={
                        row ===
                          tests.rows.find(
                            (r) => !r.checked && r.allowed && r.requirementMet && !r.failure,
                          ) &&
                        !negative &&
                        !repeat
                          ? 'accent'
                          : 'secondary'
                      }
                      aria-pressed={yes}
                      disabled={!canConfirm}
                      onClick={() =>
                        run((api) => api.setFinalCheck({ ...base(), key: row.key, value: !yes }))
                      }
                    />
                    {yes && <Stamp registry={model.registry} item={row.confirmation} />}
                  </div>
                )}
                <FaultButton
                  size="s"
                  text="Не соответствует"
                  view="secondary"
                  disabled={!row.allowed || model.busy}
                  onClick={() => setNegative({ key: row.key, text: '' })}
                />
              </div>
            </div>
            {negative?.key === row.key && (
              <section className="confirmation" aria-label="Несоответствие">
                <h4>Несоответствие</h4>
                {f ? (
                  <>
                    <p className="basis-text">{f.detail}</p>
                    <Stamp registry={model.registry} item={f} />
                    <div className="actions">
                      <CardButton
                        size="s"
                        view="secondary"
                        text="Причина устранена — повторить"
                        disabled={model.busy}
                        onClick={() => {
                          setNegative(null);
                          run((api) => api.retryFinalCheck({ ...base(), key: row.key }));
                        }}
                      />
                      <CardButton
                        size="s"
                        text="Отмена"
                        view="secondary"
                        onClick={() => setNegative(null)}
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <TextArea
                      label="Фактический результат"
                      rows={4}
                      maxLength={1000}
                      value={negative.text}
                      onChange={(e) => setNegative({ key: row.key, text: e.target.value })}
                    />
                    <div className="actions">
                      <CardButton
                        size="s"
                        view="secondary"
                        text="Зафиксировать"
                        disabled={model.busy || !negative.text.trim()}
                        onClick={() => {
                          const detail = negative.text;
                          setNegative(null);
                          run((api) => api.failFinalCheck({ ...base(), key: row.key, detail }));
                        }}
                      />
                      <CardButton
                        size="s"
                        text="Отмена"
                        view="secondary"
                        onClick={() => setNegative(null)}
                      />
                    </div>
                  </>
                )}
              </section>
            )}
          </React.Fragment>
        );
      })}
      <Blockers blockers={tests.blockers} done={tests.done} />
    </section>
  );
}
