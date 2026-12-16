import React, { useState } from 'react';
import { Badge, BodyS, Checkbox, TextField } from '@salutejs/sdds-serv';
import { CardButton, useCardReadOnly } from './card-readonly.jsx';
import { Stamp } from './assembly_finish/ui-common.jsx';
import { RegistrySelect } from './registry/RegistrySelect.jsx';
import { pauseReasons } from './returns/episode.ts';
import './ui/cabinet-popover.css';
import { deviceModel } from './api/device-models.ts';
import { HeadMarking } from './HeadMarking.jsx';
import { DevicePairingPanel } from './DevicePairingPanel.jsx';
import { headBadge, HeadBindingPanel } from './HeadBindingPanel.jsx';
import { SessionButton } from './DangerButton.jsx';

const recordStamp = (r) => (r ? { by: r.actorId, at: r.at } : null);

export function StageSessionControls({
  apartment,
  model,
  actorId,
  role,
  pauseLabel = 'Приостановить',
  reason = '',
  showReason = true,
}) {
  const [request, setRequest] = useState(null);
  const action = apartment.paused ? 'resume' : 'pause';
  const label = apartment.paused ? 'Продолжить работу' : pauseLabel;
  return (
    <div className="installer-pause" role="group" aria-label="Управление сборкой">
      {reason && showReason && <BodyS>{reason}</BodyS>}
      <SessionButton
        paused={apartment.paused}
        size="s"
        text={label}
        disabled={model.busy || Boolean(reason)}
        onClick={() => {
          model.invalidate();
          setRequest({
            role,
            actorId,
            rowId: apartment.id,
            action,
            expectedRevision: model.registry.revision,
          });
        }}
      />
      {request?.expectedRevision === model.registry.revision && (
        <section className="confirmation cab-popover" aria-label="Подтверждение рабочего действия">
          <BodyS>
            {label}: квартира {apartment.number}
          </BodyS>
          {request.action === 'pause' && (
            <div className="installer-pause-reason">
              <RegistrySelect
                label="Причина паузы"
                value={request.pauseReason || ''}
                options={pauseReasons.map((value) => ({ value, label: value }))}
                onChange={(pauseReason) => setRequest({ ...request, pauseReason })}
              />
            </div>
          )}
          <CardButton
            size="xs"
            view="accent"
            text="Подтвердить действие"
            disabled={
              model.busy ||
              (request.action === 'pause' && !pauseReasons.includes(request.pauseReason))
            }
            onClick={() => {
              const command = request;
              setRequest(null);
              model.changeWorkSession(command);
            }}
          />
          <CardButton
            size="xs"
            text="Отменить действие"
            view="secondary"
            disabled={model.busy}
            onClick={() => setRequest(null)}
          />
        </section>
      )}
    </div>
  );
}

export function HeadStagePanel({ apartment, model, actorId, role, code }) {
  const [preview, setPreview] = useState(null);
  const [observed, setObserved] = useState({});
  const readOnly = useCardReadOnly();
  const position = model.positionPolicy;
  const rules = model.workspace.headControls.find((p) => p.code === code);
  if (!rules) return null;
  const identity = {
    ...rules,
    binding: rules.model ? { model: rules.model, sn: position.sn } : null,
  };
  const marking = { ...identity, reason: rules.markReason };
  const badge = headBadge(identity, marking?.verified && marking?.marked);
  const current = preview?.request.expectedRevision === model.registry.revision;
  function offer(kind, details) {
    model.invalidate();
    setPreview({
      kind,
      request: {
        ...details,
        role,
        actorId,
        rowId: apartment.id,
        expectedRevision: model.registry.revision,
      },
    });
  }
  return (
    <section aria-label="Головные устройства">
      {position && (
        <section className="confirmation" aria-label={`Головная позиция ${position.code}`}>
          <header className="device-card-head">
            <h4>
              {position.code} · {position.name || position.model}
            </h4>
            <Badge size="s" text={badge.text} view={badge.view} appearance={badge.appearance} />
          </header>
          <HeadBindingPanel
            apartment={apartment}
            model={model}
            actorId={actorId}
            role={role}
            code={position.code}
          />
          <div className="installer-identity">
            <div>
              <h4>2. Сверка с корпусом</h4>
              {identity.binding && (
                <code>
                  {deviceModel(identity.binding.model).name} · S/N: {identity.binding.sn}
                </code>
              )}
              {identity.reason && <small>{identity.reason}</small>}
              {identity.verified && (
                <small>
                  {marking.marked
                    ? 'Сверка текущего экземпляра сохранена.'
                    : 'Сверка сохранена. Маркировка ещё не подтверждена.'}
                </small>
              )}
              {identity.verified && (
                <Stamp
                  registry={model.registry}
                  item={recordStamp(apartment.headIdentityChecks?.[code])}
                />
              )}
            </div>
            <Checkbox
              label="Совпадают"
              checked={identity.verified}
              disabled={model.busy || !position.allowedActions.includes('confirmHeadIdentity')}
              onChange={() =>
                offer('identity', {
                  code: position.code,
                  expectedBinding: identity.token,
                  confirmed: true,
                })
              }
            />
          </div>
          <HeadMarking
            key={`${actorId}:${model.registry.revision}:${identity.token}`}
            apartment={apartment}
            model={model}
            role={role}
            actorId={actorId}
            code={position.code}
            view={marking}
          />
          {/* Системный минимум v8.12 (сверка + маркировка) не добавляет отдельных проверок Hn. */}
          {rules.checks.length > 0 && (
            <section aria-label={`Обязательные проверки ${position.code}`}>
              <h4>Обязательные проверки</h4>
              <BodyS>Фиксируйте фактическое наблюдение. Приём команды не доказывает реакцию.</BodyS>
              {rules.checks.map((check) => (
                <section key={check.id} className="confirmation">
                  <h5>{check.title}</h5>
                  <p className="check-instruction">{check.instruction}</p>
                  <p>Ожидается: {check.expected}</p>
                  {check.result && (
                    <p>
                      {check.passed ? 'Пройдено' : 'Не пройдено'} ·{' '}
                      <Stamp registry={model.registry} item={recordStamp(check.result)} />
                      <br />
                      Наблюдение: {check.result.observed}
                    </p>
                  )}
                  {check.reason && <BodyS>{check.reason}</BodyS>}
                  {!readOnly && (
                    <TextField
                      aria-label={`Наблюдение ${check.id}`}
                      value={observed[check.id] || ''}
                      disabled={
                        model.busy ||
                        !model.workspace.stages.heads.allowedActions.includes('recordHeadCheck') ||
                        Boolean(check.reason)
                      }
                      onChange={(event) => {
                        setPreview(null);
                        setObserved({ ...observed, [check.id]: event.target.value });
                      }}
                    />
                  )}
                  <div className="actions">
                    {[true, false].map((passed) => (
                      <CardButton
                        size="xs"
                        key={String(passed)}
                        text={passed ? 'Проверка пройдена' : 'Проверка не пройдена'}
                        view="secondary"
                        disabled={
                          model.busy ||
                          !model.workspace.stages.heads.allowedActions.includes(
                            'recordHeadCheck',
                          ) ||
                          Boolean(check.reason) ||
                          !observed[check.id]?.trim()
                        }
                        onClick={() =>
                          offer('check', {
                            checkId: check.id,
                            contextToken: check.token,
                            passed,
                            observed: observed[check.id],
                          })
                        }
                      />
                    ))}
                  </div>
                </section>
              ))}
            </section>
          )}
        </section>
      )}
      <p className="position-footer">
        Позиция завершится автоматически после всех проверок и маркировки.
      </p>
      {current && (
        <section className="confirmation" aria-label="Подтверждение рабочего действия">
          <BodyS>
            {preview.kind === 'identity'
              ? `${position.code}: ${identity.binding.model}, S/N ${identity.binding.sn}`
              : `${position.code}: ${preview.request.passed ? 'Пройдено' : 'Не пройдено'}`}
          </BodyS>
          <CardButton
            size="xs"
            view="accent"
            text={
              preview.kind === 'identity' ? 'Подтвердить действие' : 'Сохранить результат проверки'
            }
            disabled={model.busy}
            onClick={() => {
              const command = preview;
              setPreview(null);
              if (command.kind === 'identity') model.confirmHeadIdentity(command.request);
              else model.runApi((api) => api.recordHeadCheck(command.request));
            }}
          />
          <CardButton
            size="xs"
            text="Отменить действие"
            view="secondary"
            disabled={model.busy}
            onClick={() => setPreview(null)}
          />
        </section>
      )}
    </section>
  );
}

export function DeviceStagePanel({ apartment, model, actorId, role, code, channel }) {
  return (
    <section aria-label="Состав этапа устройств">
      <DevicePairingPanel
        apartment={apartment}
        model={model}
        actorId={actorId}
        role={role}
        code={code}
        channel={channel}
      />
    </section>
  );
}
