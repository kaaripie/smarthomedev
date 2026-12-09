import React, { useState } from 'react';
import { BodyS, Button, Checkbox } from '@salutejs/sdds-serv';
import { headMarkingState } from './api/head-marking.mjs';
import { HeadLabelPrint } from './HeadLabelPrint.jsx';

export function HeadMarking({ apartment, model, actorId, role, code }) {
  const [deviceLabel, setDeviceLabel] = useState(false);
  const [printed, setPrinted] = useState(false);
  const [slotLabel, setSlotLabel] = useState(false);
  const [preview, setPreview] = useState(null);
  const view = headMarkingState(model.registry, apartment, actorId, code);
  const disabled = model.busy || Boolean(view.reason) || view.marked;
  const current = preview && preview.expectedRevision === model.registry.revision;
  function change(setter, value) {
    setPreview(null);
    setter(value);
  }
  return (
    <section aria-label={`Маркировка ${code}`}>
      <h4>3. Маркировка</h4>
      {view.reason && <BodyS>{view.reason}</BodyS>}
      <HeadLabelPrint apartment={apartment} model={model} actorId={actorId} code={code} />
      <Checkbox
        label="Напечатаны"
        checked={printed || view.marked}
        disabled={disabled}
        onChange={() => {
          setPreview(null);
          setPrinted(!printed);
          if (printed) {
            setDeviceLabel(false);
            setSlotLabel(false);
          }
        }}
      />
      {view.marked ? (
        <BodyS>Маркировка текущего экземпляра подтверждена.</BodyS>
      ) : (
        <>
          <Checkbox
            label="Наклеена на устройство"
            checked={deviceLabel}
            disabled={disabled || !printed}
            onChange={() => change(setDeviceLabel, !deviceLabel)}
          />
          <Checkbox
            label="Наклеена на слот"
            checked={slotLabel}
            disabled={disabled || !printed}
            onChange={() => change(setSlotLabel, !slotLabel)}
          />
          <Button
            text="Подтвердить маркировку"
            disabled={disabled || !printed || !deviceLabel || !slotLabel}
            onClick={() => {
              model.invalidate();
              setPreview({
                role,
                actorId,
                rowId: apartment.id,
                code,
                expectedRevision: model.registry.revision,
                expectedBinding: view.token,
                printed,
                deviceLabel,
                slotLabel,
              });
            }}
          />
        </>
      )}
      {current && !disabled && (
        <section className="confirmation" aria-label={`Подтверждение маркировки ${code}`}>
          <BodyS>
            {code} · {view.binding.model} · S/N {view.binding.sn}
          </BodyS>
          <BodyS>Будет сохранён факт наклеивания на этот экземпляр и его слот.</BodyS>
          <div className="actions">
            <Button
              text="Сохранить маркировку"
              disabled={model.busy}
              onClick={async () => {
                const request = preview;
                setPreview(null);
                setDeviceLabel(false);
                setSlotLabel(false);
                await model.confirmHeadMarking(request);
              }}
            />
            <Button
              text="Отменить маркировку"
              view="secondary"
              disabled={model.busy}
              onClick={() => setPreview(null)}
            />
          </div>
        </section>
      )}
    </section>
  );
}
