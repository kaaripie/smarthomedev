/**
 * UC-12 · Экран исполнения работы по смене шаблона (proto changePanel + changeConfigDialog
 * kind='replace'). Все решения о доступности — из rules.changeWorkView; команды проверяются
 * повторно на стороне ЛК (methods.mjs). Цели и отчёт configDiff — из previewTemplateReplacement
 * (в реестре только последние версии семейств, а диалогу нужны все опубликованные шаблоны).
 */
import React, { useEffect, useRef, useState } from 'react';
import { BodyS, Button, Checkbox, H5, Select, TextArea } from '@salutejs/sdds-serv';
import { TEXT, changeWorkView } from './rules.mjs';
import { finishFlowAdapterFrom, finishGate } from '../assembly_finish/projection.mjs';
import { finishFlowAdapter } from '../api/device-pairing.mjs';
import './change-work.css';

const flow = finishFlowAdapterFrom(finishFlowAdapter);

/** proto reportHTML: «Изменения и категории работ». */
function DiffReport({ rows }) {
  if (!rows.length) return <BodyS className="cw-reason">{TEXT.reportEmpty}</BodyS>;
  return (
    <table className="cw-report" aria-label={TEXT.reportTitle}>
      <caption>{TEXT.reportTitle}</caption>
      <thead>
        <tr>
          {TEXT.reportColumns.map((c) => (
            <th key={c} scope="col">
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.label + i}>
            <td>{r.label}</td>
            <td>{r.type}</td>
            <td>{r.categories || '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Reason({ id, text }) {
  return text ? (
    <BodyS id={id} className="cw-reason" role="note">
      {text}
    </BodyS>
  ) : null;
}

function Action({ id, text, action, busy, onClick, view = 'secondary' }) {
  const reasonId = id + '-reason';
  return (
    <div className="cw-action">
      <Button
        text={text}
        view={action.available ? view : 'secondary'}
        disabled={busy || !action.available}
        aria-describedby={action.reason ? reasonId : undefined}
        onClick={onClick}
      />
      <Reason id={reasonId} text={action.reason} />
    </div>
  );
}

function ReplacementForm({ apartment, model, run, base, onDone }) {
  const [targetId, setTargetId] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState(null);
  const revision = base.expectedRevision;
  // Предпросмотр перезапрашивается только при смене цели, ревизии или квартиры;
  // актуальные model/base берутся из ref, чтобы не зацикливать эффект на новых объектах.
  const latest = useRef({ model, base });
  latest.current = { model, base };
  useEffect(() => {
    let alive = true;
    const { model: current, base: request } = latest.current;
    current
      .runApi((api) =>
        api.previewTemplateReplacement({ ...request, targetId: targetId || undefined }),
      )
      .then((result) => {
        if (!alive || !result) return;
        setPreview(result);
        if (!targetId) setTargetId(result.target.id);
      });
    return () => {
      alive = false;
    };
  }, [targetId, revision, apartment.id]);
  if (!preview) return <BodyS aria-live="polite">Загрузка вариантов замены…</BodyS>;
  return (
    <section className="cw-form" aria-label={TEXT.dialogTitle}>
      <H5 role="heading" aria-level={4}>
        {TEXT.dialogTitle}
      </H5>
      <div className="cw-select">
        <Select
          size="s"
          label={TEXT.targetLabel}
          labelPlacement="outer"
          items={preview.targets.map((t) => ({ value: t.id, label: t.label }))}
          value={targetId}
          onChange={(value) => typeof value === 'string' && setTargetId(value)}
        />
      </div>
      <TextArea
        id={'cw-reason-' + apartment.id}
        aria-label={TEXT.reasonLabel}
        label={TEXT.reasonLabel}
        labelPlacement="outer"
        maxLength={4000}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />
      <BodyS>
        Текущая конфигурация: {preview.source?.name || apartment.templateLabel} · v
        {preview.source?.version ?? apartment.version}. {preview.note}
      </BodyS>
      <DiffReport rows={preview.diff} />
      <div className="actions">
        <Button
          text={preview.submit}
          view="accent"
          disabled={model.busy || !targetId || !reason.trim()}
          onClick={async () => {
            const ok = await run((api, b) =>
              api.assignTemplateReplacement({ ...b, targetId, reason }),
            );
            if (ok) onDone();
          }}
        />
        <Button text="Закрыть" view="secondary" disabled={model.busy} onClick={onDone} />
      </div>
    </section>
  );
}

export function ChangeWorkPanel({ apartment, model, role }) {
  const [open, setOpen] = useState(false);
  const registry = model.registry;
  const actorId = registry.session?.actorId;
  const state = registry;
  const gate =
    apartment.changeWork?.status === 'Применена'
      ? finishGate(state, apartment, actorId, flow).gate
      : null;
  // Права — из серверных capabilities (v8.12 allow('engineer') / has('tech') по всем ролям
  // учётной записи), а не из основной роли сессии.
  const caps = registry.capabilities?.[role] || {};
  const view = changeWorkView(state, apartment, {
    role,
    actorId,
    gate,
    engineer: caps.template === true,
    tech: typeof caps.commission === 'boolean' ? caps.commission : role === 'tech',
  });
  const work = view.work;
  const base = { role, actorId, rowId: apartment.id, expectedRevision: registry.revision };
  const run = async (operation) => {
    const result = await model.runApi((api) => operation(api, base));
    return result !== undefined;
  };
  const busy = model.busy;
  if (!view.assign.visible && !work) return null;
  return (
    <section className="cw-panel" aria-label="Работа по смене шаблона">
      {view.assign.visible && !(work && work.active) && (
        <div className="cw-assign">
          {!open && (
            <Action
              id={'cw-open-' + apartment.id}
              text={TEXT.openButton}
              action={view.assign}
              busy={busy}
              onClick={() => setOpen(true)}
            />
          )}
          {open && view.assign.available && (
            <ReplacementForm
              apartment={apartment}
              model={model}
              run={run}
              base={base}
              onDone={() => setOpen(false)}
            />
          )}
        </div>
      )}
      {work && work.active && (
        <section className="card change-work" aria-labelledby={'cw-title-' + work.id}>
          <H5 id={'cw-title-' + work.id} role="heading" aria-level={4}>
            {work.title} · {work.id}
          </H5>
          <BodyS>{work.summary}</BodyS>
          {work.reason && <BodyS>Обоснование: {work.reason}</BodyS>}
          {work.wasSealed && <BodyS className="notice warn">{TEXT.sealedWarn}</BodyS>}
          <details className="cw-diff">
            <summary>Что изменилось и что выполнить</summary>
            {work.kind === 'update' && <BodyS>{TEXT.updateNote}</BodyS>}
            <DiffReport rows={work.diff} />
          </details>
          {work.status === 'Назначена' && (
            <>
              <BodyS>{TEXT.assignedNote}</BodyS>
              <div className="cw-actions">
                {work.start.visible && (
                  <Action
                    id={'cw-start-' + work.id}
                    text={TEXT.start}
                    view="accent"
                    action={work.start}
                    busy={busy}
                    onClick={() => run((api, b) => api.startChangeWork(b))}
                  />
                )}
                {work.cancel.visible && (
                  <Action
                    id={'cw-cancel-' + work.id}
                    text={TEXT.cancel}
                    action={work.cancel}
                    busy={busy}
                    onClick={() => run((api, b) => api.cancelChangeWork(b))}
                  />
                )}
              </div>
            </>
          )}
          {work.returns.length > 0 && (
            <div className="cw-returns">
              <BodyS className="notice warn">{TEXT.demoReturn}</BodyS>
              <ol>
                {TEXT.returnSteps.map((step) => (
                  <li key={step}>
                    <BodyS>{step}</BodyS>
                  </li>
                ))}
              </ol>
              <ul className="cw-return-list" aria-label="Приборы к возврату в B2C">
                {work.returns.map((item) => (
                  <li key={item.code} className="cw-return">
                    <BodyS>
                      {item.code} · {item.name || item.model}
                      {item.sn ? ' · S/N ' + item.sn : ''}
                    </BodyS>
                    <Action
                      id={'cw-return-' + item.code}
                      text={TEXT.confirmReturn}
                      action={item}
                      busy={busy}
                      onClick={() =>
                        run((api, b) =>
                          api.confirmChangeReturn({ ...b, code: item.code, confirmed: true }),
                        )
                      }
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {work.returned.length > 0 && (
            <BodyS className="muted">
              Подтверждён возврат (демо): {work.returned.map((x) => x.code).join(', ')}
            </BodyS>
          )}
          {work.finishDisassembly.visible && (
            <Action
              id={'cw-finish-' + work.id}
              text={TEXT.finishDisassembly}
              view="accent"
              action={work.finishDisassembly}
              busy={busy}
              onClick={() => run((api, b) => api.finishDisassembly(b))}
            />
          )}
          {work.status === 'Применена' && (
            <div className="cw-applied">
              <BodyS>{TEXT.appliedNote}</BodyS>
              {work.tasks.map((task, index) => (
                <Checkbox
                  key={task.text}
                  label={task.text}
                  checked={task.done}
                  disabled={busy || !work.taskEdit.available}
                  onChange={() =>
                    run((api, b) => api.setChangeTask({ ...b, index, done: !task.done }))
                  }
                />
              ))}
              {work.newBox !== null && (
                <Checkbox
                  label={TEXT.newBox}
                  checked={work.newBox}
                  disabled={busy || !work.taskEdit.available}
                  onChange={() =>
                    run((api, b) => api.setChangeTask({ ...b, newBox: !work.newBox }))
                  }
                />
              )}
              <Reason text={work.taskEdit.available ? '' : work.taskEdit.reason} />
              {work.restartNote && <BodyS className="notice">{work.restartNote}</BodyS>}
              {work.technicalComplete ? (
                <BodyS className="flow-success">{TEXT.technicalDone}</BodyS>
              ) : (
                <Action
                  id={'cw-technical-' + work.id}
                  text={TEXT.finishTechnical}
                  view="accent"
                  action={work.finishTechnical}
                  busy={busy}
                  onClick={() => run((api, b) => api.finishChangeWork(b))}
                />
              )}
              {work.continuation && (
                <div
                  className="cw-continue"
                  role="group"
                  aria-label={TEXT.continueTitle(work.continuation.version)}
                >
                  <BodyS>
                    {TEXT.continueTitle(work.continuation.version)}. {TEXT.continueNote}
                  </BodyS>
                  <Action
                    id={'cw-continue-' + work.id}
                    text={TEXT.continueButton}
                    action={work.continuation}
                    busy={busy}
                    onClick={() => run((api, b) => api.continueVersionWork(b))}
                  />
                </div>
              )}
            </div>
          )}
        </section>
      )}
      {work && !work.active && <BodyS className="muted">{TEXT.history}</BodyS>}
    </section>
  );
}
