import React, { useState } from 'react';
import { BodyS, Button, H5 } from '@salutejs/sdds-serv';

export function ClaimApartment({ apartment, model, role, actorId }) {
  const [preview, setPreview] = useState(null);
  const actor = model.registry.workers.find((item) => item.id === actorId);
  const currentPreview =
    preview &&
    preview.rowId === apartment.id &&
    preview.actorId === actorId &&
    preview.expectedRevision === model.registry.revision;
  return (
    <section className="confirmation" aria-label="Самоназначение наладчика">
      <H5 role="heading" aria-level={3}>
        Самоназначение наладчика
      </H5>
      <BodyS>Квартира свободна и доступна для назначения. Самоназначение не начинает сборку.</BodyS>
      <Button
        size="s"
        view={preview ? 'secondary' : 'accent'}
        text="Взять квартиру себе"
        disabled={model.busy}
        onClick={() =>
          setPreview({
            role,
            rowId: apartment.id,
            actorId,
            expectedRevision: model.registry.revision,
          })
        }
      />
      {currentPreview && (
        <section className="confirmation" aria-label="Подтверждение самоназначения">
          <BodyS>
            Квартира {apartment.number} будет назначена сотруднику «{actor.name}». Шаблон,
            фактическая версия и статус комплекта не изменятся. Работа не начнётся.
          </BodyS>
          <div className="actions">
            <Button
              size="s"
              view="accent"
              text="Подтвердить самоназначение"
              disabled={model.busy}
              onClick={() => {
                const request = preview;
                setPreview(null);
                model.takeApartment(request);
              }}
            />
            <Button
              size="s"
              view="secondary"
              text="Отменить самоназначение"
              disabled={model.busy}
              onClick={() => setPreview(null)}
            />
          </div>
        </section>
      )}
    </section>
  );
}
