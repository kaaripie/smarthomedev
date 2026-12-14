import React, { useState } from 'react';
import { BodyS, Button, H5 } from '@salutejs/sdds-serv';
import { configuration } from './template-versions.ts';
import { headIdentityState, workSessionReason } from './api/work-session.ts';
import { headMarkingState } from './api/head-marking.ts';
import { HeadMarking } from './HeadMarking.jsx';
import { headProgress } from './head-progress.ts';
import { SessionButton } from './DangerButton.jsx';

export function WorkControls({ apartment, model, actorId, role }) {
  const [preview, setPreview] = useState(null);
  if (
    !model.registry.technician?.work ||
    apartment.worker !== actorId ||
    apartment.started !== true ||
    // Отгруженная квартира: пауза/возобновление сервиса — единственная штатная кнопка
    // сервисного баннера (ServicePanel; в эталоне одна pauseWork() в шапке). Здесь дубль дал бы
    // отключённую кнопку с «Обычная сборка уже завершена».
    apartment.shipped
  )
    return null;
  const action = apartment.paused ? 'resume' : 'pause';
  const label = apartment.paused ? 'Продолжить работу' : 'Приостановить работу';
  const reason = workSessionReason(model.registry, apartment, actorId, action);
  const positions = configuration(apartment, model.registry.templates)?.positions;
  const heads = Array.isArray(positions)
    ? positions.filter(
        (position) => typeof position?.type === 'string' && position.type.startsWith('head-'),
      )
    : [];
  const progress = headProgress(
    heads.map((position) => ({
      code: position.code,
      ...headMarkingState(model.registry, apartment, actorId, position.code),
    })),
  );
  function offer(kind, details, description) {
    model.invalidate();
    setPreview({
      kind,
      description,
      request: {
        ...details,
        role,
        actorId,
        rowId: apartment.id,
        expectedRevision: model.registry.revision,
      },
    });
  }
  const current = preview && preview.request.expectedRevision === model.registry.revision;
  return (
    <section className="confirmation" aria-label="Управление сборкой">
      <H5 role="heading" aria-level={3}>
        Управление сборкой
      </H5>
      <BodyS>{apartment.paused ? 'Работа приостановлена.' : 'Сборка в работе.'}</BodyS>
      <BodyS>Прогресс сохраняется. Незавершённые операции нельзя остановить этой кнопкой.</BodyS>
      {reason && <BodyS>{reason}</BodyS>}
      <SessionButton
        paused={apartment.paused}
        size="s"
        text={label}
        disabled={model.busy || Boolean(reason)}
        onClick={() => offer('session', { action }, `${label}: квартира ${apartment.number}`)}
      />
      <H5 role="heading" aria-level={3}>
        Головные устройства
      </H5>
      <BodyS>Перенос устройств и печать здесь не выполняются. Сверка не завершает этап.</BodyS>
      <section aria-label="Прогресс головных устройств">
        {!progress.valid ? (
          <BodyS>Невозможно рассчитать прогресс: проверьте состав и уникальность кодов Hn.</BodyS>
        ) : progress.total > 0 ? (
          <>
            <BodyS>
              Привязано: {progress.bound} из {progress.total}. Сверено: {progress.verified} из{' '}
              {progress.total}. Маркировано: {progress.marked} из {progress.total}.
            </BodyS>
            <ul>
              {progress.remaining.map((item) => (
                <li key={item.code}>
                  {item.code}: {item.action}
                </li>
              ))}
            </ul>
            <BodyS>Сводка не подтверждает обязательные проверки и не завершает этап наладки.</BodyS>
          </>
        ) : (
          <BodyS>В снимке пока нет состава головных устройств.</BodyS>
        )}
      </section>
      {heads.map((position, index) => {
        const view = headIdentityState(model.registry, apartment, actorId, position.code);
        const marking = headMarkingState(model.registry, apartment, actorId, position.code);
        return (
          <section
            key={`${position.code}:${index}`}
            className="confirmation"
            aria-label={`Головная позиция ${position.code}`}
          >
            <BodyS>
              {position.code} · модель по шаблону: {position.model}
            </BodyS>
            {view.binding && (
              <>
                <BodyS>Модель экземпляра: {view.binding.model}</BodyS>
                <BodyS>S/N: {view.binding.sn}</BodyS>
                <BodyS>Device ID: {view.binding.deviceId}</BodyS>
              </>
            )}
            {view.reason && <BodyS>{view.reason}</BodyS>}
            {view.verified && (
              <BodyS>
                {marking.marked
                  ? 'Сверка текущего экземпляра сохранена.'
                  : 'Сверка сохранена. Маркировка ещё не подтверждена.'}
              </BodyS>
            )}
            <Button
              size="s"
              view="secondary"
              text="Совпадают"
              disabled={model.busy || Boolean(view.reason) || view.verified}
              onClick={() =>
                offer(
                  'identity',
                  {
                    code: position.code,
                    expectedBinding: view.token,
                    confirmed: true,
                  },
                  `${position.code}: ${view.binding.model}, S/N ${view.binding.sn}`,
                )
              }
            />
            <HeadMarking
              key={`${actorId}:${model.registry.revision}:${view.token}`}
              apartment={apartment}
              model={model}
              actorId={actorId}
              role={role}
              code={position.code}
            />
          </section>
        );
      })}
      {current && (
        <section className="confirmation" aria-label="Подтверждение рабочего действия">
          <BodyS>{preview.description}</BodyS>
          <BodyS>Фактический шаблон и привязки не изменятся.</BodyS>
          <div className="actions">
            <Button
              size="s"
              view="accent"
              text="Подтвердить действие"
              disabled={model.busy}
              onClick={() => {
                const saved = preview;
                setPreview(null);
                if (saved.kind === 'identity') model.confirmHeadIdentity(saved.request);
                else model.changeWorkSession(saved.request);
              }}
            />
            <Button
              size="s"
              view="secondary"
              text="Отменить действие"
              disabled={model.busy}
              onClick={() => setPreview(null)}
            />
          </div>
        </section>
      )}
    </section>
  );
}
