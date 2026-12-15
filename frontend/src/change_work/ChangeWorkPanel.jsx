/**
 * UC-12 · Экран исполнения работы по новой версии шаблона (proto changePanel, kind='update').
 * Все решения о доступности — из rules.changeWorkView; команды проверяются повторно на стороне
 * ЛК (methods.ts). Разукомплектования и замены шаблона здесь нет: устройства освобождает
 * «Заменить устройство», собранный комплект обновляется через доработку с основанием.
 */
import { CabinetDisclosure, CabinetTable } from '../CabinetData.jsx';
import { NegativeNotice } from '../notify.jsx';
import React from 'react';
import { BodyS, Button, Checkbox, H5 } from '@salutejs/sdds-serv';
import { TEXT, changeWorkView } from './rules.ts';
import { finishFlowAdapterFrom, finishGate } from '../assembly_finish/projection.ts';
import { finishFlowAdapter } from '../api/device-pairing.ts';
import './change-work.css';

const flow = finishFlowAdapterFrom(finishFlowAdapter);

/** proto reportHTML: «Изменения и категории работ». */
function DiffReport({ rows }) {
  if (!rows.length) return <BodyS className="cw-reason">{TEXT.reportEmpty}</BodyS>;
  return (
    <>
      <H5 as="h4">{TEXT.reportTitle}</H5>
      <CabinetTable
        label={TEXT.reportTitle}
        data={rows}
        columns={[
          { id: 'label', label: TEXT.reportColumns[0] },
          { id: 'type', label: TEXT.reportColumns[1] },
          { id: 'categories', label: TEXT.reportColumns[2], renderCell: (value) => value || '—' },
        ]}
      />
    </>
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
        size="s"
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

// showReason=false: основание уже в шапке карточки («Основание работ»), здесь не повторяется.
export function ChangeWorkPanel({ apartment, model, role, showReason = true }) {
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
  if (!work) return null;
  return (
    <section className="cw-panel" aria-label="Работа по новой версии шаблона">
      {work && work.active && (
        <section className="card change-work" aria-labelledby={'cw-title-' + work.id}>
          <H5 id={'cw-title-' + work.id} role="heading" aria-level={4}>
            {work.title} · {work.id}
          </H5>
          <BodyS>{work.summary}</BodyS>
          {showReason && work.reason && <BodyS>Обоснование: {work.reason}</BodyS>}
          {work.wasSealed && <NegativeNotice text={TEXT.sealedWarn} />}
          <CabinetDisclosure className="cw-diff" title={<>Что изменилось и что выполнить</>}>
            {work.kind === 'update' && <BodyS>{TEXT.updateNote}</BodyS>}
            <DiffReport rows={work.diff} />
          </CabinetDisclosure>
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
              Подтверждён возврат: {work.returned.map((x) => x.code).join(', ')}
            </BodyS>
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
