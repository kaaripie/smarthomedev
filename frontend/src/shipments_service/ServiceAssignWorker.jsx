// «Назначить/Сменить наладчика» из шапки карточки квартиры и баннера сервиса (Р-134): те же
// команды ЛК и тот же предпросмотр, что у массового назначения реестра
// (prepare({kind:'worker', ids:[id]}) → assign), без отдельной логики. Доступность и причину
// отказа выдаёт API ЛК (allowedActions/blockers 'assignWorker', предпросмотр).
import React, { useState } from 'react';
import { BodyS, Button } from '@salutejs/sdds-serv';
import { CabinetModalFrame } from '../ui/CabinetModal.jsx';
import { AssignmentPreview } from '../registry/AssignmentPreview.jsx';

export function ServiceAssignWorker({ model, role, apartment, workers, reason = '' }) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const title = apartment.worker ? 'Сменить наладчика' : 'Назначить наладчика';
  const preview = model.preview;
  const ready =
    open && preview?.kind === 'worker' && preview.items.some((a) => a.id === apartment.id);
  const hint = 'assign-worker-reason-' + apartment.id;
  async function start() {
    setTarget('');
    setOpen(true);
    await model.prepare({ role, kind: 'worker', ids: [apartment.id] });
  }
  function close() {
    setOpen(false);
    model.invalidate();
  }
  async function commit() {
    const result = await model.assign(target);
    if (result) setOpen(false);
  }
  return (
    <>
      <Button
        size="s"
        view="secondary"
        text={title}
        disabled={model.busy || Boolean(reason)}
        aria-describedby={reason ? hint : undefined}
        onClick={start}
      />
      {reason && (
        <BodyS
          id={hint}
          className="assign-worker-reason"
          role="note"
          aria-label={title + ': недоступно'}
        >
          {reason}
        </BodyS>
      )}
      {open && (
        <CabinetModalFrame id="assignment-preview" className="shipments-modal" onClose={close}>
          {ready ? (
            <AssignmentPreview
              preview={preview}
              target={target}
              onTarget={setTarget}
              options={workers.map((worker) => ({ value: worker.id, label: worker.name }))}
              onCommit={commit}
              onCancel={close}
            />
          ) : (
            !model.error && <BodyS role="status">Проверка доступности…</BodyS>
          )}
        </CabinetModalFrame>
      )}
    </>
  );
}
