import { CabinetDisclosure } from './CabinetData.jsx';
import { demoBuild } from './build-mode.ts';
import { installerTools } from './installer-tools.ts';
import { stampText } from './assembly_finish/ui-common.jsx';
import { formatCompactDate } from './cabinet-dates.ts';
import React, { useState } from 'react';
import { Badge, BodyS } from '@salutejs/sdds-serv';
import { CardButton } from './card-readonly.jsx';
import { configuration } from './template-versions.ts';
import { devicePairingView, PAIRING_TEXT, statusElsewhere } from './api/device-pairing.ts';
import { deviceModel, showsSerial } from './api/device-models.ts';
import { DeviceCheckSteps } from './DeviceCheckSteps.jsx';
import { CHECK_TEXT } from './api/device-checks.ts';
import { useDeviceOperationPoll } from './useDeviceOperation.ts';
import { DangerButton } from './DangerButton.jsx';
import { ReplaceDeviceButton, ReplaceDeviceDialog } from './ReplaceDevice.jsx';

const tone = { Готово: 'positive', Назначен: 'accent', 'Не назначен': 'default' };

function pickPosition(positions, code) {
  return positions.find((p) => p.code === code) || positions[0];
}

// UC-07: карточка прибора этапа «Устройства» (pairingPanel + foundDeviceCard прототипа).
export function DevicePairingPanel({ apartment, model, actorId, role, code, channel }) {
  const [confirm, setConfirm] = useState(null);
  useDeviceOperationPoll(model, { apartment, actorId, role });
  const view = devicePairingView(model.registry, apartment, actorId, model.workspace);
  const snapshot = configuration(apartment, model.registry.templates);
  const rooms = Array.isArray(snapshot?.rooms) ? snapshot.rooms : [];
  // Выбор {code, channel} хранит AssemblyWorkspace (дерево), сбрасывая его при смене квартиры/этапа.
  const position = pickPosition(view.positions, code);
  const revision = model.registry.revision;
  const base = { role, actorId, rowId: apartment.id };
  const run = (operation) => {
    setConfirm(null);
    model.runApi(operation);
  };
  const actions = model.positionPolicy.allowedActions;
  const enabled = actions.includes('startDevicePairing') && !model.busy;
  // «Заменить устройство» (flowWrongPeripheral): в сервисной замене доступно и после этапа.
  const resetEnabled = actions.includes('rejectPairedDevice') && !model.replaceBusy;
  const current = confirm?.revision === revision ? confirm : null;
  return (
    <section aria-label="Подключение устройств" className="device-pairing">
      {view.reason && view.reason !== 'Подключение устройств доступно на этапе «Устройства»' && (
        <BodyS role="note">{view.reason}</BodyS>
      )}
      {position && (
        <section className="confirmation device-card" aria-label={`Позиция ${position.code}`}>
          <div className="device-card-head">
            <h4>
              {position.code} · {position.name || deviceModel(position.model).name}
            </h4>
            <Badge
              text={position.status}
              view={tone[position.status]}
              appearance={position.status === 'Не назначен' ? 'transparent' : undefined}
              size="s"
            />
          </div>
          <BodyS>
            {[
              rooms.find((r) => r?.id === position.room)?.name,
              deviceModel(position.model).name,
              position.parent,
            ]
              .filter(Boolean)
              .join(' · ')}
          </BodyS>
          <DeviceCheckSteps
            key={position.code}
            apartment={apartment}
            model={model}
            actorId={actorId}
            role={role}
            position={position}
            channel={channel}
          >
            <li>
              <h5>1. Подключение физического устройства</h5>
              {position.binding ? (
                <div className="found-device" role="group" aria-label="Найденное устройство">
                  <p>
                    ✓ <strong>{deviceModel(position.binding.model).name}</strong>{' '}
                    <small>{deviceModel(position.binding.model).typeName}</small>
                  </p>
                  {showsSerial(position.binding.model) && position.binding.sn && (
                    <p>
                      S/N: <code>{position.binding.sn}</code>
                    </p>
                  )}
                  <ReplaceDeviceButton
                    replace={replaceOf(model.workspace, position.code)}
                    busy={!resetEnabled}
                    onClick={() => {
                      model.invalidate();
                      setConfirm({ kind: 'reject', code: position.code, revision });
                    }}
                  />
                </div>
              ) : (
                <>
                  <div
                    className="pairing-head"
                    role="group"
                    aria-label={`Поиск на ${position.parent}`}
                  >
                    <div>
                      <strong>
                        {position.parent} · {headName(snapshot, position.parent)}
                      </strong>
                      <BodyS>
                        {position.searchHere
                          ? PAIRING_TEXT.statusHere
                          : position.searchElsewhere
                            ? statusElsewhere(
                                position.searchElsewhere.head,
                                position.searchElsewhere.number,
                              )
                            : PAIRING_TEXT.statusIdle}
                      </BodyS>
                    </div>
                    {position.searchHere ? (
                      <CardButton
                        text="Остановить поиск"
                        size="xs"
                        view="secondary"
                        disabled={model.busy || !actions.includes('stopDevicePairing')}
                        onClick={() =>
                          run((api) =>
                            api.stopDevicePairing({ ...base, expectedRevision: revision }),
                          )
                        }
                      />
                    ) : (
                      <CardButton
                        text="Запустить поиск"
                        size="xs"
                        view="secondary"
                        disabled={!enabled}
                        onClick={() =>
                          run((api) =>
                            api.startDevicePairing({
                              ...base,
                              code: position.code,
                              expectedRevision: revision,
                            }),
                          )
                        }
                      />
                    )}
                  </div>
                  {!position.parentReady && <BodyS>Сначала привяжите {position.parent}</BodyS>}
                  <BodyS>
                    {position.searchHere ? PAIRING_TEXT.hintActive : PAIRING_TEXT.hintIdle}
                  </BodyS>
                  {demoBuild && model.isDemo && position.searchHere && (
                    <div className="proto-test" role="group" aria-label="Поиск на стенде">
                      <CardButton
                        text="Эмулировать нахождение устройства"
                        size="xs"
                        view="secondary"
                        disabled={model.busy}
                        onClick={() =>
                          run((api) =>
                            installerTools('findDevice', api, {
                              rowId: apartment.id,
                              code: position.code,
                              expectedRevision: revision,
                            }),
                          )
                        }
                      />
                    </div>
                  )}
                </>
              )}
            </li>
          </DeviceCheckSteps>
        </section>
      )}
      {confirm?.kind === 'reject' && (
        <ReplaceDeviceDialog
          id="device-replace"
          code={confirm.code}
          service={view.service}
          note={view.service ? '' : PAIRING_TEXT.wrongDevice}
          confirmText="Отключить устройство"
          stale={confirm.revision !== revision}
          busy={!resetEnabled}
          onClose={() => setConfirm(null)}
          onConfirm={() =>
            run((api) =>
              api.rejectPairedDevice({ ...base, code: confirm.code, expectedRevision: revision }),
            )
          }
        />
      )}
      {view.extras.length > 0 && (
        <section aria-label="Лишние физические приборы" className="extras">
          <h5>Лишние физические приборы</h5>
          {view.extras.map((extra) => (
            <div key={extra.deviceId} className="extra-row">
              <span>
                {extra.name} · {extra.deviceId}
              </span>
              <DangerButton
                text="Убрать из комплекта"
                size="xs"
                disabled={
                  model.busy ||
                  !model.workspace.stages.devices.allowedActions.includes('removeExtraDevice')
                }
                onClick={() => {
                  model.invalidate();
                  setConfirm({ kind: 'extra', deviceId: extra.deviceId, revision });
                }}
              />
            </div>
          ))}
        </section>
      )}
      {current?.kind === 'extra' && (
        <section className="confirmation" aria-label="Исключить лишнее устройство">
          <h5>Исключить лишнее устройство</h5>
          <BodyS>{PAIRING_TEXT.removeExtra}</BodyS>
          <DangerButton
            size="xs"
            text="Прибор убран, исключить"
            disabled={model.busy}
            onClick={() =>
              run((api) =>
                api.removeExtraDevice({
                  ...base,
                  deviceId: current.deviceId,
                  expectedRevision: revision,
                }),
              )
            }
          />
          <CardButton size="xs" text="Отмена" view="secondary" onClick={() => setConfirm(null)} />
        </section>
      )}
      {demoBuild && model.isDemo && !view.reason && (
        <div className="proto-test">
          <CardButton
            text="Смоделировать лишнее устройство"
            size="xs"
            view="secondary"
            disabled={model.busy}
            onClick={() =>
              run((api) =>
                installerTools('extra', api, {
                  rowId: apartment.id,
                  actorId,
                  expectedRevision: revision,
                }),
              )
            }
          />
        </div>
      )}
      <CabinetDisclosure className="device-stage-summary" title={<>Состояние и история этапа</>}>
        <section
          className={`stage-status${view.stage.blockers.length ? '' : ' done'}`}
          aria-label="Состояние этапа «Устройства»"
        >
          <strong>
            {view.stage.blockers.length ? CHECK_TEXT.stageAuto : CHECK_TEXT.stageDone}
          </strong>
          <BodyS>
            Физических приборов: {view.stage.counters.physicalBound} из{' '}
            {view.stage.counters.physicalTotal} назначено
          </BodyS>
          <BodyS>
            Логических устройств: {view.stage.counters.logicalDone} из{' '}
            {view.stage.counters.logicalTotal} проверено
          </BodyS>
          {view.stage.blockers.length > 0 && (
            <CabinetDisclosure title={<>Осталось выполнить: {view.stage.blockers.length}</>}>
              <ul>
                {view.stage.blockers.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </CabinetDisclosure>
          )}
        </section>
        {view.history.length > 0 && (
          <>
            <h5>Журнал подключения</h5>
            <ul>
              {view.history.map((item, index) => (
                <li key={index}>
                  {item.text}
                  {item.detail ? ` · ${item.detail}` : ''} ·{' '}
                  {item.actorId
                    ? stampText(model.registry, { by: item.actorId, at: item.at })
                    : formatCompactDate(item.at)}
                </li>
              ))}
            </ul>
          </>
        )}
        {Array.isArray(apartment.headCheckHistory) && apartment.headCheckHistory.some(Boolean) && (
          <>
            <h5>История проверок Hn</h5>
            <ul>
              {apartment.headCheckHistory.filter(Boolean).map((item, index) => (
                <li key={index}>
                  {item.code} · {item.passed ? 'Пройдено' : 'Не пройдено'} · {item.observed} ·{' '}
                  {stampText(model.registry, { by: item.actorId, at: item.at })}
                </li>
              ))}
            </ul>
          </>
        )}
      </CabinetDisclosure>
    </section>
  );
}

function replaceOf(workspace, code) {
  return workspace?.positions?.find((p) => p.code === code)?.replace ?? null;
}

function headName(snapshot, code) {
  const head = snapshot?.positions?.find((p) => p?.code === code);
  return deviceModel(head?.model).name;
}
