import React, { useState } from 'react';
import { Badge, BodyS, Button, Checkbox, TextField } from '@salutejs/sdds-serv';
import { configuration } from './template-versions.mjs';
import { deviceModel } from './api/device-models.mjs';
import { headStageState } from './api/head-stage.mjs';
import { headIdentityState, workSessionReason } from './api/work-session.mjs';
import { headMarkingState } from './api/head-marking.mjs';
import { HeadMarking } from './HeadMarking.jsx';
import { DevicePairingPanel } from './DevicePairingPanel.jsx';
import { headBadge, HeadBindingPanel } from './HeadBindingPanel.jsx';

export function useHeadStageCommands(model) {
  return { pending: false, error: '', run: model.runApi };
}

export function StageSessionControls({
  apartment,
  model,
  actorId,
  role,
  pauseLabel = 'Приостановить',
}) {
  const [request, setRequest] = useState(null);
  const action = apartment.paused ? 'resume' : 'pause';
  const label = apartment.paused ? 'Продолжить работу' : pauseLabel;
  const reason = workSessionReason(model.registry, apartment, actorId, action);
  return (
    <div className="installer-pause" role="group" aria-label="Управление сборкой">
      {reason && <BodyS>{reason}</BodyS>}
      <Button
        size="s"
        view="secondary"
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
        <section className="confirmation" aria-label="Подтверждение рабочего действия">
          <BodyS>
            {label}: квартира {apartment.number}
          </BodyS>
          <Button
            view="accent"
            text="Подтвердить действие"
            disabled={model.busy}
            onClick={() => {
              const command = request;
              setRequest(null);
              model.changeWorkSession(command);
            }}
          />
          <Button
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

export function HeadStagePanel({ apartment, model, actorId, role, code, commands }) {
  const [preview, setPreview] = useState(null);
  const [observed, setObserved] = useState({});
  const snapshot = configuration(apartment, model.registry.templates);
  const positions = Array.isArray(snapshot?.positions) ? snapshot.positions.filter(Boolean) : [];
  const heads = positions.filter((p) => typeof p.type === 'string' && p.type.startsWith('head-'));
  const position = heads.find((p) => p.code === code) || heads[0];
  const state = headStageState(model.registry, apartment, actorId, { client: true });
  const identity =
    position &&
    headIdentityState(model.registry, apartment, actorId, position.code, { client: true });
  const marking =
    position &&
    headMarkingState(model.registry, apartment, actorId, position.code, { client: true });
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
            <Badge size="s" text={badge.text} view={badge.view} />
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
            </div>
            <Checkbox
              label="Совпадают"
              checked={identity.verified}
              disabled={model.busy || Boolean(identity.reason) || identity.verified}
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
            actorId={actorId}
            role={role}
            code={position.code}
          />
          {/* Системный минимум v8.12 (сверка + маркировка) не добавляет отдельных проверок Hn. */}
          {state.checks.some((c) => c.code === position.code) && (
            <section aria-label={`Обязательные проверки ${position.code}`}>
              <h4>Обязательные проверки</h4>
              <BodyS>Фиксируйте фактическое наблюдение. Приём команды не доказывает реакцию.</BodyS>
              {state.checks
                .filter((c) => c.code === position.code)
                .map((check) => (
                  <section key={check.id} className="confirmation">
                    <h5>{check.title}</h5>
                    <p className="check-instruction">{check.instruction}</p>
                    <p>Ожидается: {check.expected}</p>
                    {check.result && (
                      <p>
                        {check.passed ? 'Пройдено' : 'Не пройдено'} · {check.result.actorId} ·{' '}
                        {check.result.at}
                        <br />
                        Наблюдение: {check.result.observed}
                      </p>
                    )}
                    {check.reason && <BodyS>{check.reason}</BodyS>}
                    <TextField
                      aria-label={`Наблюдение ${check.id}`}
                      value={observed[check.id] || ''}
                      disabled={model.busy || Boolean(check.reason)}
                      onChange={(event) => {
                        setPreview(null);
                        setObserved({ ...observed, [check.id]: event.target.value });
                      }}
                    />
                    <div className="actions">
                      {[true, false].map((passed) => (
                        <Button
                          key={String(passed)}
                          text={passed ? 'Проверка пройдена' : 'Проверка не пройдена'}
                          view="secondary"
                          disabled={
                            model.busy || Boolean(check.reason) || !observed[check.id]?.trim()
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
              : `${preview.request.passed ? 'Пройдено' : 'Не пройдено'}: ${preview.request.observed}`}
          </BodyS>
          <Button
            view="accent"
            text={
              preview.kind === 'identity' ? 'Подтвердить действие' : 'Сохранить результат проверки'
            }
            disabled={model.busy}
            onClick={() => {
              const command = preview;
              setPreview(null);
              if (command.kind === 'identity') model.confirmHeadIdentity(command.request);
              else commands.run((api) => api.recordHeadCheck(command.request));
            }}
          />
          <Button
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
  const history = Array.isArray(apartment.headCheckHistory)
    ? apartment.headCheckHistory.filter(Boolean)
    : [];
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
      <details>
        <summary>История проверок Hn</summary>
        <ul>
          {history.map((item, index) => (
            <li key={index}>
              {item.code} · {item.passed ? 'Пройдено' : 'Не пройдено'} · {item.observed} ·{' '}
              {item.actorId} · {item.at}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
