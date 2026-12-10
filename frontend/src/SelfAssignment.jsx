import React, { useState } from 'react';
import { BodyS, Button, H5 } from '@salutejs/sdds-serv';
import { selfAssignmentReason } from './api/self-assignment.mjs';
import { AssemblyWorkspace } from './AssemblyWorkspace.jsx';

export function SelfAssignment({ apartment, model, role, actorId, quickClaim }) {
  const [preview, setPreview] = useState(null);
  if (!model.registry.technician?.work) return null;
  if (!quickClaim)
    return <AssemblyWorkspace apartment={apartment} model={model} actorId={actorId} role={role} />;
  const reason = selfAssignmentReason(
    apartment,
    model.registry.templates,
    actorId,
    model.registry.workers,
  );
  const actor = model.registry.workers.find((item) => item.id === actorId);
  if (apartment.worker && apartment.worker !== actorId)
    return (
      <section aria-label="Доступ к наладке">
        <BodyS>
          Квартира назначена другому наладчику: {apartment.workerLabel || apartment.worker}. Начать
          или продолжить наладку может только назначенный исполнитель.
        </BodyS>
      </section>
    );
  if (reason && !apartment.worker) return <BodyS>{reason}</BodyS>;
  if (reason)
    return <AssemblyWorkspace apartment={apartment} model={model} actorId={actorId} role={role} />;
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
      <BodyS>
        {reason ||
          'Квартира свободна и доступна для назначения. Самоназначение не начинает сборку.'}
      </BodyS>
      <Button
        size="s"
        view={preview ? 'secondary' : 'accent'}
        text="Взять квартиру себе"
        disabled={model.busy || Boolean(reason)}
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
              disabled={model.busy || Boolean(reason)}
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
      <AssemblyWorkspace
        key={actorId}
        apartment={apartment}
        model={model}
        actorId={actorId}
        role={role}
      />
    </section>
  );
}
