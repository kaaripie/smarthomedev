import React, { useState } from 'react';
import { BodyS, Select } from '@salutejs/sdds-serv';

export function DemoTechnicianSession({ role, workers, busy, onChange, children }) {
  const [actorId, setActorId] = useState(workers[0]?.id || '');
  if (role !== 'tech') return null;
  return (
    <>
      <section className="confirmation" aria-label="Демонстрационная сессия наладчика">
        <BodyS>
          Демоаккаунт выбирается вручную: авторизации в прототипе нет. В рабочей системе сотрудника
          определяет сервер. Смена демоаккаунта не меняет назначение квартиры и историю действий.
        </BodyS>
        <Select
          label="Демоаккаунт наладчика"
          labelPlacement="outer"
          items={workers.map((item) => ({ value: item.id, label: item.name }))}
          value={actorId}
          disabled={busy}
          onChange={(...args) => {
            const value = args.find((item) => typeof item === 'string');
            if (value !== undefined && workers.some((item) => item.id === value)) {
              onChange();
              setActorId(value);
            }
          }}
        />
      </section>
      {children(actorId)}
    </>
  );
}
