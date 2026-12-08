import React, { useState } from 'react';
import { BodyS, Button, H5, Select } from '@salutejs/sdds-serv';
import { selfAssignmentReason } from './api/self-assignment.mjs';
import { AssemblyPreparation } from './AssemblyPreparation.jsx';

export function SelfAssignment({ apartment, model, role }) {
  const [actorId, setActorId] = useState(model.registry.workers[0]?.id || '');
  const [preview, setPreview] = useState(null);
  if (role !== 'tech') return null;
  const reason = selfAssignmentReason(apartment, model.registry.templates, actorId);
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
      <BodyS>
        Демоаккаунт выбирается вручную: авторизации в прототипе нет. В рабочей системе сотрудника
        определяет сервер.
      </BodyS>
      <Select
        label="Демоаккаунт наладчика"
        labelPlacement="outer"
        items={model.registry.workers.map((item) => ({ value: item.id, label: item.name }))}
        value={actorId}
        disabled={model.busy}
        onChange={(...args) => {
          const value = args.find((item) => typeof item === 'string');
          if (value !== undefined) {
            setActorId(value);
            setPreview(null);
            model.invalidate();
          }
        }}
      />
      <BodyS>
        {reason ||
          'Квартира свободна и доступна для назначения. Самоназначение не начинает сборку.'}
      </BodyS>
      <Button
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
              text="Подтвердить самоназначение"
              disabled={model.busy || Boolean(reason)}
              onClick={() => {
                const request = preview;
                setPreview(null);
                model.takeApartment(request);
              }}
            />
            <Button
              view="secondary"
              text="Отменить самоназначение"
              disabled={model.busy}
              onClick={() => setPreview(null)}
            />
          </div>
        </section>
      )}
      <AssemblyPreparation
        key={actorId}
        apartment={apartment}
        model={model}
        actorId={actorId}
        role={role}
      />
    </section>
  );
}
