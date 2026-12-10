import { NegativeNotice } from '../notify.jsx';
import React, { useState } from 'react';
import { BodyS, Button, Checkbox, TextArea, TextField } from '@salutejs/sdds-serv';
import { configuration } from '../template-versions.mjs';
import { FINAL_TEXT } from '../scenarios/texts.mjs';
import { scenarioModel } from './projection.mjs';
import { Blockers, commandBase, finishView, Reason, Stamp } from './ui-common.jsx';

const RUN_TEXT = {
  unavailable: 'Запуск сценария из кабинета пока недоступен: в API умного дома нет такой операции',
};

function ScenarioRecipe({ snapshot, scenario }) {
  const r = scenarioModel().scenarioRecipeView(snapshot, scenario);
  const device = (d) => (
    <span className="scenario-device">
      {d?.name}
      {d?.room ? ' (' + d.room + ')' : ''}
    </span>
  );
  return (
    <>
      {r.issuesText && <NegativeNotice text={r.issuesText} />}
      <div className="scenario-recipe">
        <div>
          <strong>ЕСЛИ</strong>
          <div className="scenario-condition-stack">
            {r.nonDevice.map((c, i) => (
              <React.Fragment key={'n' + i}>
                {i > 0 && <div className="scenario-phrase-or">ИЛИ</div>}
                <div className="scenario-view-phrase">
                  <span className="scenario-phrase-label">{c.label}</span> {c.value}
                </div>
              </React.Fragment>
            ))}
            {r.orBetweenBlocks && <div className="scenario-phrase-or">ИЛИ</div>}
            {r.groups.map((g, k) => (
              <React.Fragment key={'g' + k}>
                {k > 0 && <div className="scenario-link-view">ИЛИ</div>}
                <div className={g.length > 1 ? 'scenario-and-group' : 'scenario-single-group'}>
                  {g.map((o, j) => (
                    <React.Fragment key={j}>
                      {j > 0 && <div className="scenario-link-view">И</div>}
                      <div className="scenario-view-condition">
                        {device(o.device)} · <span>{o.event}</span>
                      </div>
                    </React.Fragment>
                  ))}
                </div>
              </React.Fragment>
            ))}
          </div>
        </div>
        <div>
          <strong>ТОГДА</strong>
          <ol>
            {r.actions.map((x, i) => (
              <li key={i}>
                {x.target ? (
                  <>
                    {device(x.target)} · <span>{x.detail}</span>
                  </>
                ) : (
                  <span>{x.detail}</span>
                )}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </>
  );
}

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
  const [count, setCount] = useState(null);
  const [negative, setNegative] = useState(null);
  const [repeat, setRepeat] = useState(false);
  const [running, setRunning] = useState('');
  if (!view.tests) return <Reason text={view.reason} />;
  const t = configuration(apartment, model.registry.templates);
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
          <Button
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
            <Button
              size="s"
              view="critical"
              text="Снять результаты и повторить"
              disabled={model.busy}
              onClick={() => {
                setRepeat(false);
                run((api) => api.repeatFinalChecks(base()));
              }}
            />
            <Button size="s" text="Отмена" view="secondary" onClick={() => setRepeat(false)} />
          </div>
        </section>
      )}
      <p className="final-intro">Не снимайте комплект со стенда до завершения проверок.</p>
      {!(model.browsingStep && view.reason?.startsWith('Сначала подтвердите шаг')) && (
        <Reason text={view.reason} />
      )}
      {tests.noScenarios && <p className="muted">{FINAL_TEXT.noScenarios}</p>}
      {tests.rows.map((row, i) => {
        const f = row.failure;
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
                {row.scenario && t && <ScenarioRecipe snapshot={t} scenario={row.scenario} />}
                {row.run && (
                  <small className="final-run">
                    Запуск отмечен {new Date(row.run.at).toLocaleString('ru-RU')}. Подтвердите
                    результат на стенде.
                  </small>
                )}
                {row.kind === 'scenario' && capability === 'unavailable' && !yes && !row.run && (
                  <small className="finish-emulation">{RUN_TEXT[capability]}</small>
                )}
              </div>
              <div className="flow-quality-actions">
                {row.kind === 'scenario' && (
                  <Button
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
                          ? 'Интернет отключён'
                          : row.engineer
                            ? 'Проверка выполнена'
                            : 'Сценарий сработал'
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
                  <Button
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
                )}
                <Button
                  size="s"
                  text="Не соответствует"
                  view={f ? 'critical' : 'secondary'}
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
                      <Button
                        size="s"
                        view="secondary"
                        text="Причина устранена — повторить"
                        disabled={model.busy}
                        onClick={() => {
                          setNegative(null);
                          run((api) => api.retryFinalCheck({ ...base(), key: row.key }));
                        }}
                      />
                      <Button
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
                      <Button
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
                      <Button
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
