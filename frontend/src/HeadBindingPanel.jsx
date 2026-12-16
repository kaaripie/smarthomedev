import { NegativeNotice } from './notify.jsx';
import { demoBuild } from './build-mode.ts';
import { installerTools } from './installer-tools.ts';
// UC-06: первичная привязка Hn на этапе «Головные устройства» (эталон v8.12: flowHeadPanel,
// speakerBindingHTML, flowHubCards, flowHeadWrong). Только через API ЛК; действия УД в демо
// явно эмулируются («Тест прототипа», «эмулировать успешную привязку»).
import React, { useEffect, useRef, useState } from 'react';
import { BodyS, Spinner, TextField } from '@salutejs/sdds-serv';
import { CardButton, useCardReadOnly } from './card-readonly.jsx';
import { Stamp } from './assembly_finish/ui-common.jsx';
import { deviceModel } from './api/device-models.ts';
import {
  HEAD_BINDING_TEXT as T,
  accountMissing,
  hubHomeStep,
  hubsFound,
} from './api/head-binding.ts';
import { ReplaceDeviceButton, ReplaceDeviceDialog } from './ReplaceDevice.jsx';
import './head-binding.css';

const DELAY = 650; // как setTimeout(…, 650) в v8.12

export function headBadge(view, done) {
  if (done) return { text: 'Готово', view: 'positive' };
  return view?.binding
    ? { text: 'Назначен', view: 'accent' }
    : { text: 'Не назначен', view: 'default', appearance: 'transparent' };
}

const refocus = new Set();

/** Р-05: та же отметка шага «Поиск устройства» в карточке только для чтения – из строки карточки. */
function HeadBindingRecord({ apartment, model, code }) {
  const binding = apartment.headBindings?.[code];
  const bound = binding?.status === 'confirmed' && apartment.bound?.[code] === binding.deviceId;
  return (
    <section className="head-binding" aria-label={`${T.search} ${code}`}>
      <div className="head-binding-title">
        <h4>1. {T.search}</h4>
      </div>
      {bound ? (
        <div
          className="head-result"
          role="status"
          aria-label={`Подключено: ${deviceModel(binding.model).name}`}
        >
          <div>
            <b>✓ {deviceModel(binding.model).name}</b>
            <br />
            S/N: <span className="code">{binding.sn}</span> · Device ID:{' '}
            <span className="code">{binding.deviceId}</span>
            <br />
            <Stamp
              registry={model.registry}
              item={{ by: binding.by || binding.actorId, at: binding.at }}
            />
          </div>
        </div>
      ) : (
        <BodyS>Устройство не привязано.</BodyS>
      )}
    </section>
  );
}

export function HeadBindingPanel({ apartment, model, actorId, role, code }) {
  const revision = model.registry.revision;
  const [loaded, setLoaded] = useState(null);
  const [failure, setFailure] = useState('');
  const [serial, setSerial] = useState(null);
  const [busy, setBusy] = useState(null); // { kind: 'speaker' | 'hub' }
  const [wrong, setWrong] = useState(null);
  const timer = useRef(null);
  const field = useRef(null);
  const rowId = apartment.id;

  // Привязку выполняет только наладчик; остальные роли видят карточку только для чтения
  // (сверка ниже показывает модель и S/N) и не запрашивают рабочее состояние стенда.
  const readOnly = useCardReadOnly();
  const worker =
    !readOnly && (role === 'tech' || Boolean(model.positionPolicy?.allowedActions?.length));
  useEffect(() => {
    let alive = true;
    setFailure('');
    if (!worker) return undefined;
    model.api
      .getHeadBinding({ role, actorId, rowId, code })
      .then((result) => {
        if (!alive) return;
        setLoaded({ revision: result.revision, code, view: result.view });
      })
      .catch(
        (error) => alive && setFailure(error.message || 'Не удалось получить состояние привязки'),
      );
    return () => {
      alive = false;
    };
  }, [model.api, revision, role, actorId, rowId, code, worker]);

  // Смена позиции, квартиры, аккаунта или ревизии прерывает эмулируемое ожидание (как flowOperation).
  useEffect(() => {
    clearTimeout(timer.current);
    setBusy(null);
    setWrong(null);
  }, [rowId, code, actorId]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const view = loaded?.code === code && loaded.revision === revision ? loaded.view : null;
  const editable = Boolean(view?.speaker && !view.speaker.serialConfirmed);
  useEffect(() => {
    const key = `${rowId}:${code}`;
    if (!editable || !refocus.has(key) || !field.current) return;
    refocus.delete(key);
    field.current.focus();
    field.current.select?.();
  }, [editable, rowId, code]);
  if (!worker) return <HeadBindingRecord apartment={apartment} model={model} code={code} />;
  if (failure) return <NegativeNotice text={failure} />;
  if (!view) return <BodyS>Загрузка состояния привязки…</BodyS>;
  if (!view.kind) return view.reason ? <BodyS>{view.reason}</BodyS> : null;

  const base = { role, actorId, rowId, code };
  const replace = model.workspace?.positions?.find((p) => p.code === code)?.replace ?? null;
  const enabled =
    model.positionPolicy.allowedActions.includes('bindHead') && !view.reason && !model.busy;
  const run = (method, extra = {}) =>
    model.runApi((api) => api[method]({ ...base, ...extra, expectedRevision: revision }));
  function emulate(kind) {
    clearTimeout(timer.current);
    setBusy({ kind });
    const expectedRevision = revision;
    timer.current = setTimeout(() => {
      setBusy(null);
      model.runApi((api) => installerTools(kind, api, { ...base, expectedRevision }));
    }, DELAY);
  }
  function stop() {
    clearTimeout(timer.current);
    setBusy(null);
  }

  return (
    <section className="head-binding" aria-label={`${T.search} ${code}`}>
      <div className="head-binding-title">
        <h4>1. {T.search}</h4>
      </div>
      {view.reason && <BodyS>{view.reason}</BodyS>}
      {view.binding ? (
        <div
          className="head-result"
          role="status"
          aria-label={`Подключено: ${view.name || view.model}`}
        >
          <div>
            <b>✓ {view.name || view.model}</b> · {view.kind === 'hub' ? 'Хаб' : 'Колонка'}
            <br />
            S/N: <span className="code">{view.binding.sn}</span> · Device ID:{' '}
            <span className="code">{view.binding.deviceId}</span>
          </div>
          <ReplaceDeviceButton
            replace={replace}
            busy={model.replaceBusy ?? model.busy}
            onClick={() => setWrong({ expectedRevision: revision })}
          />
        </div>
      ) : view.kind === 'speaker' ? (
        <SpeakerSteps
          view={view}
          enabled={enabled}
          busy={busy?.kind === 'speaker'}
          serial={serial}
          setSerial={setSerial}
          field={field}
          onApp={() => run('confirmSpeakerApp')}
          onSerial={() => {
            const sn = String(
              field.current?.value ?? serial ?? view.speaker.serialDraft ?? '',
            ).trim();
            if (!sn) return;
            run('confirmSpeakerSerial', { sn });
          }}
          onReopen={async () => {
            stop();
            // Карточка пересоздаётся на новой ревизии: фокус переносим в новое поле (v8.12 focus+select).
            refocus.add(`${rowId}:${code}`);
            const ok = await run('reopenSpeakerSerial');
            if (!ok) refocus.delete(`${rowId}:${code}`);
          }}
          onEmulate={demoBuild && (() => emulate('speaker'))}
        />
      ) : (
        <HubSteps
          view={view}
          enabled={enabled}
          busy={busy?.kind === 'hub'}
          onRegister={
            demoBuild &&
            (() =>
              model.runApi((api) =>
                installerTools('register', api, { ...base, expectedRevision: revision }),
              ))
          }
          onCreateHome={
            demoBuild &&
            (() =>
              model.runApi((api) =>
                installerTools('home', api, { ...base, expectedRevision: revision }),
              ))
          }
          onUse={(deviceId) => run('useServiceHub', { deviceId })}
          onEmulate={demoBuild && (() => emulate('hub'))}
          onStop={stop}
        />
      )}
      {!view.binding && (
        <BodyS className="step-locked">
          Сверка с корпусом ·{' '}
          <span className="lock-note">
            {view.kind === 'hub' ? T.verifyLockedHub : T.verifyLockedSpeaker}
          </span>
        </BodyS>
      )}
      {wrong && (
        <ReplaceDeviceDialog
          id="head-wrong-device"
          code={code}
          service={apartment.workCase?.kind === 'service'}
          note={view.kind === 'hub' ? T.wrongHub : T.wrongSpeaker}
          confirmText={T.wrongConfirm}
          stale={wrong.expectedRevision !== revision}
          busy={model.replaceBusy ?? model.busy}
          onClose={() => setWrong(null)}
          onConfirm={() => {
            const expectedRevision = wrong.expectedRevision;
            setWrong(null);
            model.runApi((api) => api.returnHeadDevice({ ...base, expectedRevision }));
          }}
        />
      )}
    </section>
  );
}

function SpeakerSteps({
  view,
  enabled,
  busy,
  serial,
  setSerial,
  field,
  onApp,
  onSerial,
  onReopen,
  onEmulate,
}) {
  const first = view.speaker.appConfirmed;
  const second = Boolean(first && view.speaker.serialConfirmed);
  const value = second ? view.speaker.serialConfirmed : (serial ?? view.speaker.serialDraft ?? '');
  return (
    <ol className="speaker-binding">
      <li className={`speaker-stage ${first ? 'is-complete' : ''}`} data-speaker-stage="1">
        <div className="speaker-stage-title">
          <span className="speaker-stage-number">{first ? '✓' : '1'}</span>
          <p>{T.speakerStep1}</p>
          {first ? (
            <span className="speaker-stage-done">{T.done}</span>
          ) : (
            <CardButton
              view="secondary"
              text={T.done}
              size="xs"
              disabled={!enabled}
              onClick={onApp}
            />
          )}
        </div>
      </li>
      <li
        className={`speaker-stage ${!first ? 'is-locked' : ''} ${second ? 'is-complete' : ''}`}
        data-speaker-stage="2"
      >
        <div className="speaker-stage-title">
          <span className="speaker-stage-number">{second ? '✓' : '2'}</span>
          <p>{T.speakerStep2}</p>
        </div>
        <p className="speaker-stage-help">{T.speakerStep2Help}</p>
        <div className="speaker-serial-row">
          <TextField
            ref={field}
            aria-label={T.speakerSerialLabel}
            autoComplete="off"
            spellCheck={false}
            value={value}
            disabled={!first || second || !enabled}
            onChange={(event) => setSerial(event.target.value)}
          />
          {second ? (
            <CardButton
              text={T.wrongDevice}
              view="clear"
              size="xs"
              disabled={!enabled && !busy}
              onClick={onReopen}
            />
          ) : (
            <CardButton
              view="secondary"
              text={T.done}
              size="xs"
              disabled={!first || !enabled || !String(value).trim()}
              onClick={onSerial}
            />
          )}
        </div>
      </li>
      <li className={`speaker-stage ${!second ? 'is-locked' : ''}`} data-speaker-stage="3">
        <div className="speaker-stage-title">
          <span className="speaker-stage-number">3</span>
          <p>
            {T.speakerStep3Before}
            <b>{T.speakerPhrase}</b>
            {T.speakerStep3After}
          </p>
        </div>
        {second ? (
          <>
            <div className="speaker-wait" role="status" aria-live="polite">
              <Spinner size="s" aria-hidden="true" />
              <span>{busy ? T.speakerAppearing : T.speakerWaiting}</span>
            </div>
            <small className="speaker-stage-help">
              Серийный номер: <span className="code">{view.speaker.serialConfirmed}</span>
            </small>
            {demoBuild && view.demo && (
              <div className="speaker-emulation">
                <CardButton
                  text={T.speakerEmulate}
                  view="clear"
                  size="xs"
                  disabled={!enabled || busy}
                  onClick={onEmulate}
                />
              </div>
            )}
          </>
        ) : (
          <p className="speaker-stage-help">{T.speakerStep3Locked}</p>
        )}
      </li>
    </ol>
  );
}

function HubSteps({ view, enabled, busy, onRegister, onCreateHome, onUse, onEmulate, onStop }) {
  const hub = view.hub;
  const ready = hub.registered && hub.home;
  return (
    <>
      <div className="hub-context">
        <div className={`hub-status ${hub.registered ? 'ok' : 'bad'}`}>
          <span aria-hidden="true">{hub.registered ? '✓' : '!'}</span>
          <div>
            <b>{T.account}</b>
            <small>{hub.registered ? hub.email : accountMissing(hub.actorName)}</small>
          </div>
          {!hub.registered && demoBuild && view.demo && (
            <CardButton
              view="secondary"
              text={T.register}
              size="xs"
              disabled={!enabled}
              onClick={onRegister}
            />
          )}
        </div>
        <div className={`hub-status ${hub.home ? 'ok' : 'bad'}`}>
          <span aria-hidden="true">{hub.home ? '✓' : '!'}</span>
          <div>
            <b>{T.home}</b>
            <small>
              {hub.home ? hub.home.name : hub.registered ? T.homeMissing : T.homeAfterRegistration}
            </small>
          </div>
          {hub.registered && !hub.home && demoBuild && view.demo && (
            <CardButton
              view="secondary"
              text={T.createHome}
              size="xs"
              disabled={!enabled}
              onClick={onCreateHome}
            />
          )}
        </div>
        {hub.home && (
          <>
            <ol className="head-instruction">
              <li>{T.hubSteps[0]}</li>
              <li>{hubHomeStep(hub.home.name)}</li>
              <li>{T.hubSteps[2]}</li>
              <li>{T.hubSteps[3]}</li>
            </ol>
            <div className="hub-candidates">
              <p className="muted hub-candidates-caption">
                {hub.hubs.length ? hubsFound(hub.hubs.length) : T.hubsNone}
              </p>
              {hub.hubs.map((item) => (
                <div
                  key={item.deviceId}
                  className="head-result found-candidate"
                  role="status"
                  aria-label={`Найдено: ${item.name}`}
                >
                  <div>
                    <b>● {item.name}</b> · Хаб
                    <br />
                    S/N: <span className="code">{item.sn}</span> · Device ID:{' '}
                    <span className="code">{item.deviceId}</span>
                  </div>
                  <CardButton
                    view="secondary"
                    text={T.use}
                    size="xs"
                    disabled={!enabled || busy || !item.compatible}
                    onClick={() => onUse(item.deviceId)}
                  />
                </div>
              ))}
              <small className="muted">{T.hubsNote}</small>
            </div>
          </>
        )}
      </div>
      {busy && (
        <div className="flow-row">
          <span role="status">{T.hubSearching}</span>
          <CardButton text={T.stop} view="secondary" size="xs" onClick={onStop} />
        </div>
      )}
      {demoBuild && view.demo && (
        <div className="proto-test">
          <CardButton
            className="hub-emulation-action"
            text={busy ? T.hubEmulateBusy : T.hubEmulate}
            view="secondary"
            size="xs"
            disabled={!enabled || busy || !ready}
            onClick={onEmulate}
          />
        </div>
      )}
    </>
  );
}
