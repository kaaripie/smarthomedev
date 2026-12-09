import React, { useState } from 'react';
import { BodyS, Button, Checkbox, H5, Table } from '@salutejs/sdds-serv';
import { assemblyManifest, assemblyStartReason, preparationChecks } from './api/assembly-start.mjs';
import { WorkControls } from './WorkControls.jsx';

const columns = [
  { id: 'type', label: 'Тип устройства' },
  { id: 'model', label: 'Модель' },
  { id: 'quantity', label: 'Количество' },
];

export function AssemblyPreparation({ apartment, model, actorId, role }) {
  const [checks, setChecks] = useState({});
  const [preview, setPreview] = useState(false);
  if (!model.registry.technician?.work || apartment.worker !== actorId) return null;
  if (apartment.started === true) {
    return <WorkControls apartment={apartment} model={model} actorId={actorId} role={role} />;
  }
  const manifest = assemblyManifest(apartment, model.registry.templates);
  const reason = assemblyStartReason(model.registry, apartment, actorId);
  const complete = preparationChecks.every(({ key }) => checks[key] === true);
  return (
    <section className="confirmation" aria-label="Подготовка к сборке">
      <H5 role="heading" aria-level={3}>
        Подготовка к сборке
      </H5>
      <BodyS>
        Квартира {apartment.number} · {apartment.templateLabel} · v{apartment.version}
      </BodyS>
      {manifest.reason ? (
        <BodyS>{manifest.reason}</BodyS>
      ) : (
        <>
          <div
            className="assembly-manifest-scroll"
            role="region"
            aria-label="Состав комплекта"
            tabIndex={0}
          >
            <Table data={manifest.items} columns={columns} />
          </div>
          <BodyS>Физических приборов: {manifest.total}. Каналы отдельно не считаются.</BodyS>
          <BodyS>Коды типов и моделей приведены из снимка назначенного шаблона.</BodyS>
        </>
      )}
      {reason && reason !== manifest.reason && <BodyS>{reason}</BodyS>}
      {preparationChecks.map(({ key, label }) => (
        <div key={key}>
          <Checkbox
            label={label}
            checked={checks[key] === true}
            disabled={model.busy || Boolean(reason) || (key !== 'devices' && !checks.devices)}
            onChange={() => {
              setPreview(false);
              setChecks((current) =>
                key === 'devices' && current.devices ? {} : { ...current, [key]: !current[key] },
              );
            }}
          />
        </div>
      ))}
      <Button
        text="Начать работу"
        disabled={model.busy || Boolean(reason) || !complete}
        onClick={() => setPreview(true)}
      />
      {preview && !reason && complete && (
        <section className="confirmation" aria-label="Подтверждение начала сборки">
          <BodyS>
            Будет отмечено начало сборки квартиры {apartment.number}. Фактический шаблон и его
            версия не изменятся. Привязка, настройка и проверка устройств здесь не выполняются.
          </BodyS>
          <div className="actions">
            <Button
              text="Подтвердить начало сборки"
              disabled={model.busy}
              onClick={() => {
                setPreview(false);
                model.startAssembly({
                  role,
                  actorId,
                  rowId: apartment.id,
                  expectedRevision: model.registry.revision,
                  token: manifest.token,
                  confirmations: { ...checks },
                });
              }}
            />
            <Button
              view="secondary"
              text="Отменить начало сборки"
              disabled={model.busy}
              onClick={() => setPreview(false)}
            />
          </div>
        </section>
      )}
    </section>
  );
}
