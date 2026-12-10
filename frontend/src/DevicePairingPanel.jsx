import { CabinetDisclosure } from './CabinetData.jsx';
import { demoBuild } from './build-mode.mjs';
import { installerTools } from './installer-tools.mjs';
import React, { useState } from 'react';
import { Badge, BodyS, Button } from '@salutejs/sdds-serv';
import { configuration } from './template-versions.mjs';
import { devicePairingView, PAIRING_TEXT, statusElsewhere } from './api/device-pairing.mjs';
import { deviceModel, showsSerial } from './api/device-models.mjs';
import { DeviceCheckSteps } from './DeviceCheckSteps.jsx';
import { CHECK_TEXT } from './api/device-checks.mjs';
import { useDeviceOperationPoll } from './useDeviceOperation.mjs';

const tone = { Готово: 'positive', Назначен: 'accent', 'Не назначен': 'default' };

function pickPosition(positions, code) {
  return positions.find((p) => p.code === code) || positions[0];
}

// UC-07: карточка прибора этапа «Устройства» (pairingPanel + foundDeviceCard прототипа).
export function DevicePairingPanel({ apartment, model, actorId, role, code, channel }) {
  const [confirm, setConfirm] = useState(null);
  useDeviceOperationPoll(model, { apartment, actorId, role });
  const view = devicePairingView(model.registry, apartment, actorId);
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
  const enabled = !view.reason && !model.busy;
  // «Не то устройство» (flowWrongPeripheral): в сервисной замене доступно и после этапа.
  const resetEnabled = !view.resetReason && !model.busy;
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
            <Badge text={position.status} view={tone[position.status]} size="s" />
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
                  <Button
                    text="Не то устройство"
                    view="clear"
                    size="xs"
                    disabled={!resetEnabled}
                    onClick={() => {
                      model.invalidate();
                      setConfirm({ kind: 'reject', code: position.code, revision });
                    }}
                  />
                  <Button
                    text="Сломалось"
                    size="xs"
                    view="clear"
                    disabled={(model.retireBusy ?? model.busy) || Boolean(view.brokenReason)}
                    onClick={() => {
                      model.invalidate();
                      setConfirm({ kind: 'broken', code: position.code, revision });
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
                      <Button
                        text="Остановить поиск"
                        size="xs"
                        view="secondary"
                        disabled={model.busy}
                        onClick={() =>
                          run((api) =>
                            api.stopDevicePairing({ ...base, expectedRevision: revision }),
                          )
                        }
                      />
                    ) : (
                      <Button
                        text="Запустить поиск"
                        size="xs"
                        view="secondary"
                        disabled={!enabled || !position.parentReady}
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
                      <Button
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
      {['broken', 'reject'].includes(current?.kind) && (
        <section
          className="confirmation"
          aria-label={current.kind === 'broken' ? 'Сломалось' : 'Не то устройство'}
        >
          <h5>{current.kind === 'broken' ? 'Сломалось' : 'Не то устройство'}</h5>
          <BodyS>
            {current.kind === 'broken'
              ? 'Неисправный экземпляр будет списан. Для этой позиции потребуется другой прибор.'
              : view.service
                ? PAIRING_TEXT.serviceWrongDevice
                : PAIRING_TEXT.wrongDevice}
          </BodyS>
          <Button
            size="xs"
            text={current.kind === 'broken' ? 'Списать экземпляр' : 'Отключить устройство'}
            view="critical"
            disabled={current.kind === 'broken' ? (model.retireBusy ?? model.busy) : model.busy}
            onClick={() =>
              run((api) =>
                api.rejectPairedDevice({
                  ...base,
                  code: current.code,
                  expectedRevision: revision,
                  ...(current.kind === 'broken' ? { disposition: 'broken' } : {}),
                }),
              )
            }
          />
          <Button size="xs" text="Отмена" view="secondary" onClick={() => setConfirm(null)} />
        </section>
      )}
      {view.extras.length > 0 && (
        <section aria-label="Лишние физические приборы" className="extras">
          <h5>Лишние физические приборы</h5>
          {view.extras.map((extra) => (
            <div key={extra.deviceId} className="extra-row">
              <span>
                {extra.name} · {extra.deviceId}
              </span>
              <Button
                text="Убрать из комплекта"
                size="xs"
                view="critical"
                disabled={!enabled}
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
          <Button
            size="xs"
            text="Прибор убран, исключить"
            view="critical"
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
          <Button size="xs" text="Отмена" view="secondary" onClick={() => setConfirm(null)} />
        </section>
      )}
      {demoBuild && model.isDemo && !view.reason && (
        <div className="proto-test">
          <Button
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
                  {item.detail ? ` · ${item.detail}` : ''} · {item.at}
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
                  {item.actorId} · {item.at}
                </li>
              ))}
            </ul>
          </>
        )}
      </CabinetDisclosure>
    </section>
  );
}

function headName(snapshot, code) {
  const head = snapshot?.positions?.find((p) => p?.code === code);
  return deviceModel(head?.model).name;
}
