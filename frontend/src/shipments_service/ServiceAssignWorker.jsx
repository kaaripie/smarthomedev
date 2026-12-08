// «Назначить/Сменить наладчика» из баннера сервиса (эталон serviceBannerHTML →
// prepareBatch('worker',[a.id])): предпросмотр и назначение – те же команды ЛК, что и
// массовое назначение реестра (previewAssignment → assign), без отдельной логики.
import React, { useState } from 'react';
import { BodyS, Button, H4, Modal } from '@salutejs/sdds-serv';

export function ServiceAssignWorker({ model, role, apartment, workers }) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const title = apartment.worker ? 'Сменить наладчика' : 'Назначить наладчика';
  const item = model.preview?.items?.find((entry) => entry.id === apartment.id);
  const ready = open && model.preview?.kind === 'worker' && item;
  async function start() {
    setTarget('');
    setOpen(true);
    await model.prepare({ role, kind: 'worker', ids: [apartment.id] });
  }
  function close() {
    setOpen(false);
    model.invalidate();
  }
  async function confirm() {
    const result = await model.assign(target);
    if (result) setOpen(false);
  }
  return (
    <>
      <Button size="s" view="secondary" text={title} disabled={model.busy} onClick={start} />
      {open && (
        <Modal
          id="service-assign-worker"
          opened
          withBlur
          closeOnEsc
          closeOnOverlayClick={false}
          onClose={close}
        >
          <section
            className="shipments-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="service-assign-worker-title"
          >
            <H4 id="service-assign-worker-title" role="heading" aria-level={2}>
              {title}
            </H4>
            <div className="shipments-modal-body">
              {!ready ? (
                <BodyS role="status">{model.error || 'Проверка доступности…'}</BodyS>
              ) : (
                <>
                  <BodyS>
                    Выбрано 1. Доступно: {item.eligible ? 1 : 0}. Исключено: {item.eligible ? 0 : 1}
                    .
                  </BodyS>
                  {!item.eligible && <BodyS className="shipments-error">{item.reason}</BodyS>}
                  <label className="shipments-field">
                    <BodyS as="span">Наладчик</BodyS>
                    <select
                      id="serviceAssignWorker"
                      value={target}
                      onChange={(event) => setTarget(event.target.value)}
                    >
                      <option value="">Выберите</option>
                      {workers.map((worker) => (
                        <option key={worker.id} value={worker.id}>
                          {worker.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <BodyS className="shipments-muted">Исключённые квартиры не изменятся.</BodyS>
                </>
              )}
            </div>
            <div className="shipments-modal-footer">
              <Button view="secondary" text="Закрыть" disabled={model.busy} onClick={close} />
              <Button
                view="default"
                text={`Применить (${ready && item.eligible ? 1 : 0})`}
                disabled={!ready || !item.eligible || !target || model.busy}
                onClick={confirm}
              />
            </div>
          </section>
        </Modal>
      )}
    </>
  );
}
