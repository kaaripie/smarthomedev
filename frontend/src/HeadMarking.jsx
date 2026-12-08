import React, { useState } from 'react';
import { BodyS, Button, Checkbox } from '@salutejs/sdds-serv';
import { headMarkingState } from './api/head-marking.mjs';
import { HeadLabelPrint } from './HeadLabelPrint.jsx';

export function HeadMarking({ apartment, model, actorId, role, code }) {
  const [deviceLabel, setDeviceLabel] = useState(false);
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
      <BodyS>Маркировка: {code} на устройстве и слоте коробки.</BodyS>
      <BodyS>
        Здесь фиксируется только фактическое наклеивание готовых наклеек. Печать и её результат этим
        действием не подтверждаются. Этап наладки не завершается.
      </BodyS>
      {view.reason && <BodyS>{view.reason}</BodyS>}
      <HeadLabelPrint
        apartment={apartment}
        model={model}
        actorId={actorId}
        role={role}
        code={code}
      />
      {view.marked ? (
        <BodyS>Маркировка текущего экземпляра подтверждена.</BodyS>
      ) : (
        <>
          <Checkbox
            label={`Код ${code} наклеен на устройство`}
            checked={deviceLabel}
            disabled={disabled}
            onChange={() => change(setDeviceLabel, !deviceLabel)}
          />
          <Checkbox
            label={`Код ${code} наклеен на слот коробки`}
            checked={slotLabel}
            disabled={disabled}
            onChange={() => change(setSlotLabel, !slotLabel)}
          />
          <Button
            text="Подтвердить маркировку"
            disabled={disabled || !deviceLabel || !slotLabel}
            onClick={() => {
              model.invalidate();
              setPreview({
                role,
                actorId,
                rowId: apartment.id,
                code,
                expectedRevision: model.registry.revision,
                expectedBinding: view.token,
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
