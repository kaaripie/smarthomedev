import { NegativeNotice } from './notify.jsx';
import { notifyFailure } from './notice-channel.ts';
import { stampText } from './assembly_finish/ui-common.jsx';
import { formatCompactDate } from './cabinet-dates.ts';
import React, { useEffect, useRef, useState } from 'react';
import { BodyS, Checkbox, Table, TextField } from '@salutejs/sdds-serv';
import { CardButton } from './card-readonly.jsx';
import { CHECK_TEXT, OPERATION_TEXT } from './api/device-checks.ts';
import { createDeviceLabelHtml } from './device-label-document.ts';
import { DangerButton } from './DangerButton.jsx';

// UC-08: шаги 2–4 карточки конечного прибора (settingsStepHTML, flowPositionPanelBase,
// channelPanel, compactPhysicalLabels прототипа v8.12). Все изменения — команды applicationApi.
// Канал выбирается узлом дерева «Комнаты и устройства» (AssemblyWorkspace, flowTree прототипа):
// props channel/onChannel. Без выбора — первый непроверенный канал (flowPositionPanel).
export function DeviceCheckSteps({
  apartment,
  model,
  actorId,
  role,
  position,
  channel: chosen,
  children,
}) {
  const check = position.check;
  const submitted = useRef(false);
  const status = check.operation?.status;
  const operationText = check.operation?.text;
  useEffect(() => {
    if (!submitted.current) return;
    if (status === 'unknown' || status === 'interrupted') {
      submitted.current = false;
      notifyFailure(operationText);
    } else if (check.settings.done) submitted.current = false;
  }, [status, operationText, check.settings.done]);
  const known = (n) => check.channels?.some((ch) => ch.index === n);
  const channel = known(chosen)
    ? chosen
    : check.channels?.find((ch) => !ch.done)?.index || check.channels?.[0]?.index || 1;
  const [failing, setFailing] = useState(null);
  const [observed, setObserved] = useState('');
  const [printing, setPrinting] = useState(false);
  const frame = useRef(null);
  const revision = model.registry.revision;
  const base = { role, actorId, rowId: apartment.id, code: position.code };
  const busy = model.busy;
  const stamp = (item) =>
    item ? stampText(model.registry, { by: item.actorId, at: item.at }) : '';
  const run = (operation) => model.runApi((api) => operation(api, revision));
  const setCheck = (kind, value, extra = {}) =>
    run((api, expectedRevision) =>
      api.setDeviceCheck({ ...base, ...extra, kind, value, expectedRevision }),
    );

  const settings = check.settings.required && (
    <li>
      <h5>2. Применение настроек</h5>
      <div className="device-settings">
        {check.settings.list.map((group, i) => (
          <div key={group.label || i}>
            {group.label && <h5>{group.label}</h5>}
            <Table
              size="s"
              borderVariant="rows"
              columns={[
                { id: 'name', label: 'Параметр' },
                { id: 'value', label: 'Значение' },
              ]}
              data={group.values.map((v) => ({ id: v.key, name: v.name, value: String(v.value) }))}
            />
          </div>
        ))}
        {check.settings.done ? (
          <small className="device-settings-stamp">
            Настройки применены ·{' '}
            {stamp({ actorId: check.settings.appliedBy, at: check.settings.appliedAt })}
          </small>
        ) : check.operation?.status === 'running' ? (
          <div role="progressbar" aria-label="Применение настроек к устройству">
            <BodyS role="status">{check.operation.text}</BodyS>
          </div>
        ) : (
          <>
            {check.operation?.status === 'unknown' && (
              <div className="flow-actions">
                <CardButton
                  text="Обновить данные позиции"
                  size="xs"
                  view="secondary"
                  disabled={busy}
                  onClick={() => model.refresh()}
                />
                <BodyS>{OPERATION_TEXT.unknownRefresh}</BodyS>
              </div>
            )}
            {check.operation?.status === 'unknown' && (
              <BodyS>{OPERATION_TEXT.unknownReplace}</BodyS>
            )}
            {check.settings.stale && <NegativeNotice text={CHECK_TEXT.staleSettings} />}
            {!check.settings.unresolved && (
              <CardButton
                text={CHECK_TEXT.applySettings}
                view="accent"
                size="xs"
                disabled={busy || !check.settings.canApply}
                title={check.bound ? '' : CHECK_TEXT.bindFirst}
                onClick={async () => {
                  submitted.current = true;
                  const accepted = await run((api, expectedRevision) =>
                    api.applyDeviceSettings({ ...base, expectedRevision }),
                  );
                  if (!accepted) submitted.current = false;
                }}
              />
            )}
          </>
        )}
      </div>
    </li>
  );

  const labels = (enabled) => (
    <li className="installer-marking device-marking">
      <div>
        <h5>Маркировка</h5>
        {!(check.multi && check.labels.ready) && <small>{CHECK_TEXT.stickHint}</small>}
      </div>
      {check.multi && check.labels.ready ? (
        <p className="flow-success">{CHECK_TEXT.sharedLabelsDone}</p>
      ) : (
        <div className="installer-mark-actions">
          <CardButton
            text={CHECK_TEXT.print}
            size="xs"
            view="secondary"
            disabled={busy || !enabled || !check.labels.canPrint}
            onClick={() => {
              model.invalidate();
              setPrinting(true);
            }}
          />
          <MarkBox
            label={CHECK_TEXT.printed}
            checked={check.labels.printok}
            stamp={stamp(check.marks.printok)}
            disabled={busy || !enabled || !check.labels.canPrinted}
            onChange={(value) => setCheck('printok', value)}
          />
          <MarkBox
            label={CHECK_TEXT.onDevice}
            checked={check.labels.device}
            stamp={stamp(check.marks.device)}
            disabled={busy || !enabled || !check.labels.canStick}
            onChange={(value) => setCheck('device', value)}
          />
          <MarkBox
            label={CHECK_TEXT.onSlot}
            checked={check.labels.slot}
            stamp={stamp(check.marks.slot)}
            disabled={busy || !enabled || !check.labels.canStick}
            onChange={(value) => setCheck('slot', value)}
          />
        </div>
      )}
    </li>
  );

  // Скрытый документ пары наклеек живёт вне окна подтверждения: печать запускается после
  // ответа сервера, когда окно уже закрыто.
  const printFrame = check.bound && (
    <iframe
      ref={frame}
      title={`Наклейки ${position.code}`}
      className="label-frame"
      srcDoc={createDeviceLabelHtml(position.code)}
      sandbox="allow-same-origin allow-modals"
    />
  );

  const printDialog = printing && check.labels.canPrint && (
    <section className="confirmation" aria-label={`Маркировка ${position.code}`}>
      <h5>Маркировка {position.code}</h5>
      {check.multi && <BodyS>{CHECK_TEXT.printShared}</BodyS>}
      <div className="label-cards">
        {['На устройство', 'На слот коробки'].map((label) => (
          <div className="label-card" key={label}>
            <small>{label}</small>
            <strong>{position.code}</strong>
            <small>KIT-{apartment.number}</small>
          </div>
        ))}
      </div>
      {!check.multi && <BodyS>{CHECK_TEXT.printNote}</BodyS>}

      <div className="actions">
        <CardButton
          size="xs"
          text={CHECK_TEXT.print}
          view="secondary"
          disabled={busy}
          onClick={() => {
            // Диалог печати открывается в жесте пользователя; после ответа API карточка
            // перемонтируется. Исход печати приложению неизвестен: «Напечатаны» подтверждает наладчик.
            setPrinting(false);
            try {
              frame.current?.contentWindow?.focus();
              frame.current?.contentWindow?.print();
            } catch {
              // печать недоступна — задание всё равно фиксируется, наладчик повторит печать
            }
            run((api, expectedRevision) =>
              api.recordDeviceLabelPrint({ ...base, expectedRevision }),
            );
          }}
        />
        <CardButton size="xs" text="Отмена" view="secondary" onClick={() => setPrinting(false)} />
      </div>
    </section>
  );

  const footer = (
    <div className="position-footer">
      {check.done ? (
        <p className="flow-success">Позиция завершена · {stamp(check.marks.done)}</p>
      ) : (
        <BodyS>{CHECK_TEXT.positionFooter}</BodyS>
      )}
    </div>
  );

  if (!check.multi) {
    return (
      <>
        <ol className="device-instructions">
          {children}
          {settings}
          <li>
            <h5>Проверка устройства</h5>
            <BodyS>{check.hint}</BodyS>
            {check.commandable && (
              <div className="flow-actions">
                {[
                  ['on', 'Включить'],
                  ['off', 'Выключить'],
                ].map(([command, label]) => (
                  <CardButton
                    key={command}
                    text={label}
                    size="xs"
                    view="secondary"
                    disabled={busy || !check.canCommand}
                    onClick={() =>
                      run((api, expectedRevision) =>
                        api.sendDeviceCommand({ ...base, command, expectedRevision }),
                      )
                    }
                  />
                ))}
              </div>
            )}
            <div className="flow-last-event" aria-live="polite" aria-label="Последнее событие">
              <small>Последнее событие</small>{' '}
              {check.fresh ? (
                <>
                  <strong>{check.fresh.detail}</strong>{' '}
                  <time>{formatCompactDate(check.fresh.at)}</time>
                </>
              ) : (
                <span>{CHECK_TEXT.noEvents}</span>
              )}
            </div>
            <MarkBox
              label={CHECK_TEXT.verified}
              checked={check.functional}
              stamp={stamp(check.marks.functional)}
              disabled={busy || !(check.canVerify || (check.functional && check.enabled))}
              onChange={(value) => setCheck('functional', value)}
            />
          </li>
          {labels(check.enabled)}
        </ol>
        {printDialog}
        {printFrame}
        {footer}
      </>
    );
  }

  const ch = check.channels.find((item) => item.index === channel) || check.channels[0];
  const chEnabled = !check.done && !ch.done && !ch.failure && check.enabled;
  return (
    <>
      <ol className="device-instructions">
        {children}
        {settings}
        <li>
          <section className="channel-panel" aria-label={`Канал ${ch.name}`}>
            <h5>Проверка {ch.label.toLowerCase()}</h5>
            {ch.failure && (
              <div className="notice-warn" role="note">
                <p>Не пройдена проверка: {ch.label}</p>
                <p>{ch.failure.observed}</p>
                <CardButton
                  text={CHECK_TEXT.retry}
                  size="xs"
                  view="secondary"
                  disabled={busy || !ch.canRetry}
                  onClick={() =>
                    run((api, expectedRevision) =>
                      api.retryChannel({ ...base, channel: ch.index, expectedRevision }),
                    )
                  }
                />
              </div>
            )}
            <div className="channel-reaction">
              <small>{CHECK_TEXT.channelHint}</small>
              <div className="channel-control-row">
                {[
                  ['on', 'Включить'],
                  ['off', 'Выключить'],
                ].map(([command, label]) => (
                  <CardButton
                    key={command}
                    text={label}
                    size="xs"
                    view="secondary"
                    disabled={busy || !ch.canCommand}
                    onClick={() =>
                      run((api, expectedRevision) =>
                        api.sendDeviceCommand({
                          ...base,
                          channel: ch.index,
                          command,
                          expectedRevision,
                        }),
                      )
                    }
                  />
                ))}
                <MarkBox
                  label={CHECK_TEXT.channelCommands}
                  checked={ch.checks.commands}
                  stamp={stamp(ch.marks.commands)}
                  disabled={busy || !(ch.canCheckCommands || (ch.checks.commands && ch.canCommand))}
                  onChange={(value) => setCheck('commands', value, { channel: ch.index })}
                />
                <MarkBox
                  label={CHECK_TEXT.channelEvent}
                  checked={ch.checks.event}
                  stamp={stamp(ch.marks.event)}
                  disabled={busy || !(ch.canCheckEvent || (ch.checks.event && ch.canCommand))}
                  onChange={(value) => setCheck('event', value, { channel: ch.index })}
                />
              </div>
            </div>
            <div className="channel-event-line" aria-live="polite">
              <span>Последнее событие этого канала:</span>{' '}
              {ch.fresh ? (
                <>
                  <span>
                    {ch.fresh.detail} · {ch.label}
                  </span>{' '}
                  <time>{formatCompactDate(ch.fresh.at)}</time>
                </>
              ) : (
                <span>{CHECK_TEXT.noChannelEvent}</span>
              )}
            </div>
            <CardButton
              text={CHECK_TEXT.mismatch}
              size="xs"
              view="clear"
              disabled={busy || !ch.canFail}
              onClick={() => {
                model.invalidate();
                setObserved('');
                setFailing({ channel: ch.index, revision });
              }}
            />
            {failing?.channel === ch.index && failing.revision === revision && (
              <section className="confirmation" aria-label="Канал не прошёл проверку">
                <h5>Не пройдена проверка: {ch.label}</h5>
                <TextField
                  label="Наблюдаемый результат"
                  aria-label="Наблюдаемый результат"
                  value={observed}
                  maxLength={1000}
                  onChange={(event) => setObserved(event.target.value)}
                />
                <div className="actions">
                  <DangerButton
                    size="xs"
                    text="Зафиксировать"
                    disabled={busy || !observed.trim()}
                    onClick={() => {
                      setFailing(null);
                      run((api, expectedRevision) =>
                        api.recordChannelFailure({
                          ...base,
                          channel: ch.index,
                          observed,
                          expectedRevision,
                        }),
                      );
                    }}
                  />
                  <CardButton
                    size="xs"
                    text="Отмена"
                    view="secondary"
                    onClick={() => setFailing(null)}
                  />
                </div>
              </section>
            )}
            <div className="position-footer">
              {ch.done ? (
                <p className="flow-success">{CHECK_TEXT.channelDone}</p>
              ) : (
                <BodyS>{CHECK_TEXT.channelFooter}</BodyS>
              )}
            </div>
          </section>
        </li>
        {labels(chEnabled || (check.enabled && check.labels.print && !check.labels.ready))}
      </ol>
      {printDialog}
      {printFrame}
      {footer}
    </>
  );
}

function MarkBox({ label, checked, stamp, disabled, onChange }) {
  return (
    <span className="flow-check">
      <Checkbox
        label={label}
        checked={checked}
        disabled={disabled}
        onChange={() => onChange(!checked)}
      />
      {checked && stamp && <small>{stamp}</small>}
    </span>
  );
}
