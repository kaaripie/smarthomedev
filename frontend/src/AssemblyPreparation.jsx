import React, { useState } from 'react';
import { BodyS, Card, Checkbox, H5, Table } from '@salutejs/sdds-serv';
import { CardButton, CardReadOnly } from './card-readonly.jsx';
import { assemblyManifest, preparationChecks } from './api/assembly-start.ts';
import { deviceModel } from './api/device-models.ts';
import { objectOf } from './assembly_finish/kit-document.ts';
import { apartmentMeta } from './registry/apartment-params.ts';
import { Stamp } from './assembly_finish/ui-common.jsx';
import { ClaimApartment } from './ClaimApartment.jsx';
import { StageSessionControls } from './HeadStagePanel.jsx';

const columns = [
  { id: 'type', label: 'Тип' },
  { id: 'model', label: 'Модель' },
  { id: 'quantity', label: 'Количество' },
];

export function AssemblyPreparation({ apartment, model, actorId, role, workspace }) {
  const [checks, setChecks] = useState({});
  const [preview, setPreview] = useState(false);
  const { allowedActions, blockers, complete: completed } = workspace.stages.preparation;
  const canStart = allowedActions.includes('startAssembly');
  const reason = blockers.startAssembly;
  // Р-05: состав комплекта строится одинаково для живой карточки и снимка готовности.
  const manifest = assemblyManifest(apartment, model.registry.templates);
  const occupied = workspace.pauseOther;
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
        <small>{workspace.template}</small>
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
        {!manifest || (!manifest.items.length && workspace.positions.length) ? (
          <>
            <ul>
              {workspace.positions.map((p) => (
                <li key={p.code}>
                  {p.code} · {p.name}
                </li>
              ))}
            </ul>
            <BodyS>Физических приборов: {workspace.positions.length}.</BodyS>
          </>
        ) : manifest.reason ? (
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
            <div style={{ alignSelf: 'stretch', textAlign: 'right' }}>
              <div style={{ fontSize: '20px', lineHeight: '28px', fontWeight: 600 }}>
                Физических приборов: {manifest.total}
              </div>
              <BodyS className="muted">Каналы отдельно не считаются</BodyS>
            </div>
          </>
        )}
        {allowedActions.includes('takeAvailableApartment') && (
          <ClaimApartment {...{ apartment, model, actorId, role }} />
        )}
        {blockers.takeAvailableApartment && <BodyS>{blockers.takeAvailableApartment}</BodyS>}
        {reason && reason !== manifest?.reason && <BodyS>{reason}</BodyS>}
        {occupied && (
          // Команда относится к другой (занятой) квартире: её права проверяет сессия той квартиры.
          <CardReadOnly.Provider value={false}>
            <StageSessionControls
              model={model}
              apartment={{ id: occupied.rowId, number: occupied.number }}
              actorId={actorId}
              role={role}
              pauseLabel={'Приостановить квартиру ' + occupied.number}
            />
          </CardReadOnly.Provider>
        )}
        {(canStart || reason || completed) &&
          preparationChecks.map(({ key, label }) => (
            <div key={key}>
              <Checkbox
                label={label}
                checked={
                  checks[key] === true ||
                  (completed && apartment.assemblyStart?.confirmations?.[key] === true)
                }
                disabled={model.busy || !canStart || (key !== 'devices' && !checks.devices)}
                onChange={() => {
                  setPreview(false);
                  setChecks((current) =>
                    key === 'devices' && current.devices
                      ? {}
                      : { ...current, [key]: !current[key] },
                  );
                }}
              />
            </div>
          ))}
        {completed && apartment.assemblyStart?.at && (
          <Stamp
            registry={model.registry}
            item={{ by: apartment.assemblyStart.actorId, at: apartment.assemblyStart.at }}
          />
        )}
        {(canStart || reason) && (
          <CardButton
            size="s"
            view={preview ? 'secondary' : 'accent'}
            text="Начать работу"
            disabled={model.busy || Boolean(reason) || !complete}
            onClick={() => setPreview(true)}
          />
        )}
        {preview && canStart && complete && (
          <section className="confirmation" aria-label="Подтверждение начала сборки">
            <BodyS>
              Будет отмечено начало сборки квартиры {apartment.number}. Фактический шаблон и его
              версия не изменятся. Привязка, настройка и проверка устройств здесь не выполняются.
            </BodyS>
            <div className="actions">
              <CardButton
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
              <CardButton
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
