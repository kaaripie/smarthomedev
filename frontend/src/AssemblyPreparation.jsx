import React, { useState } from 'react';
import { BodyS, Button, Card, Checkbox, H5, Table } from '@salutejs/sdds-serv';
import { assemblyManifest, assemblyStartReason, preparationChecks } from './api/assembly-start.mjs';
import { deviceModel } from './api/device-models.mjs';
import { objectOf } from './assembly_finish/kit-document.mjs';
import { apartmentMeta } from './registry/apartment-params.mjs';
import { activeApartment } from './api/work-session.mjs';
import { StageSessionControls } from './HeadStagePanel.jsx';

const columns = [
  { id: 'type', label: 'Тип' },
  { id: 'model', label: 'Модель' },
  { id: 'quantity', label: 'Количество' },
];

export function AssemblyPreparation({ apartment, model, actorId, role, completed }) {
  const [checks, setChecks] = useState({});
  const [preview, setPreview] = useState(false);
  if (!model.registry.technician?.work || apartment.worker !== actorId) return null;
  const manifest = assemblyManifest(apartment, model.registry.templates);
  const reason = assemblyStartReason(model.registry, apartment, actorId);
  const occupied = !apartment.started && activeApartment(model.registry, actorId, apartment.id);
  const complete = preparationChecks.every(({ key }) => checks[key] === true);
  return (
    <>
      <Card orientation="vertical" className="installer-card prep-address">
        <h3>Квартира</h3>
        <p>
          {[
            objectOf(model.registry, apartment).address,
            'Квартира ' + apartment.number,
            apartmentMeta(apartment),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <small>{apartment.templateLabel}</small>
      </Card>
      <Card
        orientation="vertical"
        role="region"
        className="installer-card prep-tasks"
        aria-label="Подготовка к сборке"
      >
        <H5 role="heading" aria-level={3}>
          1. Подготовьте устройства для наладки
        </H5>
        <BodyS>Возьмите со склада и распакуйте указанное количество приборов.</BodyS>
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
              <Table
                size="s"
                borderVariant="rows"
                data={manifest.items.map((i) => ({
                  ...i,
                  type: i.type.startsWith('head-')
                    ? 'Головное устройство'
                    : deviceModel(i.model).typeName,
                  model: deviceModel(i.model).name || i.model,
                }))}
                columns={columns}
              />
            </div>
            <BodyS>Физических приборов: {manifest.total}. Каналы отдельно не считаются.</BodyS>
          </>
        )}
        {reason && !apartment.started && reason !== manifest.reason && <BodyS>{reason}</BodyS>}
        {occupied &&
          reason ===
            `Сначала завершите или безопасно приостановите квартиру ${occupied.number}` && (
            <StageSessionControls
              model={model}
              apartment={occupied}
              actorId={actorId}
              role={role}
              pauseLabel={'Приостановить квартиру ' + occupied.number}
            />
          )}
        {preparationChecks.map(({ key, label }) => (
          <div key={key}>
            <Checkbox
              label={label}
              checked={
                checks[key] === true ||
                (completed && apartment.assemblyStart?.confirmations?.[key] === true)
              }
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
        {!completed && (
          <Button
            size="s"
            view={preview ? 'secondary' : 'accent'}
            text="Начать работу"
            disabled={model.busy || Boolean(reason) || !complete}
            onClick={() => setPreview(true)}
          />
        )}
        {preview && !reason && complete && (
          <section className="confirmation" aria-label="Подтверждение начала сборки">
            <BodyS>
              Будет отмечено начало сборки квартиры {apartment.number}. Фактический шаблон и его
              версия не изменятся. Привязка, настройка и проверка устройств здесь не выполняются.
            </BodyS>
            <div className="actions">
              <Button
                size="s"
                view="accent"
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
                size="s"
                view="secondary"
                text="Отменить начало сборки"
                disabled={model.busy}
                onClick={() => setPreview(false)}
              />
            </div>
          </section>
        )}
      </Card>
    </>
  );
}
