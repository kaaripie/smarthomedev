import React from 'react';
import { BodyS, Button, H5 } from '@salutejs/sdds-serv';

// Р-135: «Взять квартиру себе» самоназначает сразу, отдельного подтверждения нет.
export function ClaimApartment({ apartment, model, role, actorId }) {
  return (
    <section className="confirmation" aria-label="Самоназначение наладчика">
      <H5 role="heading" aria-level={3}>
        Самоназначение наладчика
      </H5>
      <BodyS>Квартира свободна и доступна для назначения. Самоназначение не начинает сборку.</BodyS>
      <Button
        size="s"
        view="accent"
        text="Взять квартиру себе"
        disabled={model.busy}
        onClick={() =>
          model.takeApartment({
            role,
            rowId: apartment.id,
            actorId,
            expectedRevision: model.registry.revision,
          })
        }
      />
    </section>
  );
}
