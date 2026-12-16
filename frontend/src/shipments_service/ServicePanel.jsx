import { notifyFailure } from '../notice-channel.ts';
import { NegativeNotice } from '../notify.jsx';
// Сервис в карточке квартиры (UC-18, Р-131): начатый «Вернуть в работу» К9 сервис, пауза,
// «Завершить сервис» с комментарием и история. Заявок и согласования нет. Права, блокеры и
// доступные действия вычисляет сервер ЛК (getApartmentService → allowedActions/blockers).
import { RegistrySelect } from '../registry/RegistrySelect.jsx';
import { CabinetDisclosure } from '../CabinetData.jsx';
import { CabinetModal } from '../ui/CabinetModal.jsx';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BodyS, Button, TextArea } from '@salutejs/sdds-serv';
import { pauseReasons } from '../returns/episode.ts';
import { SERVICE_TEXT_MAX, serviceTexts } from './service-rules.ts';
import { SERVICE_STAGES } from '../returns/return-to-work.ts';
import { ConfirmButton, DangerButton } from '../DangerButton.jsx';
import { StatusBadge } from '../KitStatusBadges.jsx';
import { kitViews } from '../registry-view.ts';
import './shipments.css';
import './service.css';
import { AssigneeName } from '../ui/Unassigned.jsx';

export function attributionDate(value) {
  if (!value) return 'Не зафиксировано';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Не зафиксировано'
    : `${date.toLocaleString('ru-RU', {
        timeZone: 'Europe/Moscow',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })} МСК`;
}

const stageLabel = (stage) => SERVICE_STAGES.find((s) => s.value === stage)?.label || '';

// Цвета прототипа: синий – «В работе», янтарный – иначе.
const statusTone = (request) => (request.status === 'Работы начаты' ? 'blue' : 'amber');

function ServiceModal({ id, title, children, submit, busy, danger, onSubmit, onClose }) {
  return (
    <CabinetModal
      id={id}
      title={title}
      onClose={onClose}
      className="shipments-modal"
      bodyClassName="shipments-modal-body"
      footerClassName="shipments-modal-footer"
      footer={
        <>
          <Button size="s" view="secondary" text="Закрыть" disabled={busy} onClick={onClose} />
          <ConfirmButton
            size="s"
            danger={danger}
            text={submit}
            disabled={busy}
            onClick={onSubmit}
          />
        </>
      }
    >
      {children}
    </CabinetModal>
  );
}

function ServiceTextArea({ label, ...props }) {
  return <TextArea label={label} aria-label={label} labelPlacement="outer" {...props} />;
}

function ServiceBanner({ request, view, actions, renderAssignWorker }) {
  const allowed = new Set(request.allowedActions);
  const active = request.status === 'Работы начаты';
  const complete = request.blockers?.complete;
  return (
    <section className="service-banner" role="status" aria-label="Сервис">
      <div className="service-banner-head">
        {/* Бейдж «Сервис» — в шапке карточки (как в реестре); здесь номер и статус заявки. */}
        <b>Сервис {request.id}</b>
        <span className={`service-status service-status-${statusTone(request)}`}>
          {request.statusLabel}
        </span>
        {active && request.paused && (
          <StatusBadge
            badge={{ key: 'pause', text: 'Работа приостановлена', view: kitViews.pause }}
          />
        )}
      </div>
      <div className="service-banner-line">
        Вернул в работу: <b>{request.author?.name}</b> · {attributionDate(request.at)}
        {request.stage ? ` · с этапа «${stageLabel(request.stage)}»` : ''}
      </div>
      <div className="service-banner-line">Описание работ: {request.problem}</div>
      <div className="service-banner-line">
        Наладчик: <AssigneeName name={request.worker?.name} />
        {active && request.startedAt
          ? ` · работа начата ${attributionDate(request.startedAt)}`
          : ''}
      </div>
      <div className="service-banner-line shipments-muted">
        Комплект у застройщика: повторная упаковка не требуется, пломба и фото прежние.
      </div>
      <div className="service-banner-actions">
        {allowed.has('assignWorker') &&
          renderAssignWorker?.({ apartmentId: view.apartmentId, worker: request.worker })}
        {active && allowed.has('complete') && (
          <span title={complete?.message || undefined}>
            <Button
              size="s"
              view="accent"
              text="Завершить сервис"
              disabled={Boolean(complete)}
              onClick={actions.complete}
            />
          </span>
        )}
        {active && (allowed.has('pause') || request.blockers?.pause) && (
          <span title={request.blockers?.pause?.message || undefined}>
            <DangerButton
              size="s"
              text="Приостановить работу"
              disabled={actions.busy || !allowed.has('pause')}
              onClick={actions.pause}
            />
          </span>
        )}
        {active && (allowed.has('resume') || request.blockers?.resume) && (
          <span title={request.blockers?.resume?.message || undefined}>
            <Button
              size="s"
              view="accent"
              text="Продолжить работу"
              disabled={actions.busy || !allowed.has('resume')}
              onClick={actions.resume}
            />
          </span>
        )}
        {/* Причину продолжения показывает плашка карточки «Продолжить нельзя» (resumeBlocker). */}
      </div>
    </section>
  );
}

export function ServiceHistory({ history }) {
  if (!history?.length) return null;
  return (
    <CabinetDisclosure className="service-history" title={`История сервиса · ${history.length}`}>
      {history.map((item) => (
        <div className="service-history-row" key={item.id}>
          <b>{item.id}</b> · {item.statusLabel} · {attributionDate(item.at)}
          <br />
          <span>{item.problem}</span>
          <small>
            Вернул в работу: {item.author?.name}
            {item.completion ? ` · Выполнено: ${item.completion}` : ''}
          </small>
        </div>
      ))}
    </CabinetDisclosure>
  );
}

export function ServicePanel({
  api,
  role,
  actorId,
  objectId,
  apartmentId,
  renderAssignWorker,
  onChanged,
  revision,
}) {
  const [view, setView] = useState(null);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [toast, setToast] = useState('');
  const toastTimer = useRef(null);
  const notify = useCallback((text) => {
    if (!text) return;
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 4000);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  const who = { role, actorId, objectId };

  const load = useCallback(async () => {
    try {
      const next = await api.getApartmentService({ role, actorId, objectId, apartmentId });
      setView(next);
      setError('');
      return next;
    } catch (failure) {
      setView(null);
      setError(failure.message || serviceTexts.noAccess);
      return null;
    }
  }, [api, role, actorId, objectId, apartmentId]);
  // revision – ревизия реестра: внешние изменения (назначение наладчика) перечитывают сервис.
  useEffect(() => {
    load();
  }, [load, revision]);

  async function run(operation, input, { close = true } = {}) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const done = await api[operation]({ ...who, ...input });
      if (close) setDialog(null);
      notify(done?.message);
      onChanged?.(done);
      await load();
    } catch (failure) {
      notifyFailure(failure.message);
      if (
        failure.code === 'CONFLICT' ||
        failure.code === 'FORBIDDEN' ||
        failure.code === 'NOT_FOUND'
      ) {
        if (failure.code !== 'CONFLICT' || failure.reason === 'STATUS_CHANGED') setDialog(null);
        await load();
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  if (error) {
    return (
      <section className="service-panel" aria-label="Сервис">
        <NegativeNotice text={error} />
      </section>
    );
  }
  if (!view) return null;
  const open = view.open;
  const submitComplete = () => {
    const completion = dialog.completion.trim();
    if (!completion) return notifyFailure(serviceTexts.noCompletion);
    run('completeServiceWork', { requestId: open.id, completion });
  };
  // Пауза/возобновление – рабочая команда сессии наладчика (changeWorkSession) с ревизией
  // реестра: устаревшая вкладка получает отказ без записи.
  const session = (action) => {
    if (action === 'pause' && !pauseReasons.includes(dialog.reason))
      return notifyFailure('Выберите причину паузы');
    return run('changeWorkSession', {
      rowId: apartmentId,
      action,
      expectedRevision: revision,
      ...(action === 'pause' ? { pauseReason: dialog.reason } : {}),
    });
  };
  const actions = {
    busy,
    pause: () => setDialog({ kind: 'pause', reason: '' }),
    resume: () => session('resume'),
    complete: () => {
      if (open.blockers?.complete) return notifyFailure(open.blockers.complete.message);
      setDialog({ kind: 'complete', completion: '' });
    },
  };
  const close = () => !busy && setDialog(null);

  return (
    <section className="service-panel" aria-label="Сервис комплекта">
      {open && (
        <ServiceBanner
          request={open}
          view={view}
          actions={actions}
          renderAssignWorker={renderAssignWorker}
        />
      )}
      {view.legacyServiceOpen && (
        <section className="service-banner" role="status" aria-label="Сервис">
          <div className="service-banner-head">
            <StatusBadge badge={{ key: 'type', text: 'Сервис', view: kitViews.service }} />
            <b>Открыт сервис</b>
          </div>
          <div className="service-banner-line shipments-muted">{serviceTexts.legacyOpen}</div>
        </section>
      )}
      <ServiceHistory history={view.history} />

      {dialog?.kind === 'pause' && open && (
        <ServiceModal
          id="service-pause"
          title="Приостановить работу"
          submit="Подтвердить"
          busy={busy}
          onSubmit={() => session('pause')}
          onClose={close}
        >
          <BodyS>Пауза доступна в безопасной точке. Причина сохранится в истории сервиса.</BodyS>
          <RegistrySelect
            label="Причина паузы"
            value={dialog.reason}
            options={pauseReasons.map((value) => ({ value, label: value }))}
            onChange={(reason) => setDialog({ ...dialog, reason })}
          />
        </ServiceModal>
      )}
      {dialog?.kind === 'complete' && open && (
        <ServiceModal
          id="service-complete"
          title={`Завершить сервис ${open.id}`}
          submit="Завершить сервис"
          busy={busy}
          onSubmit={submitComplete}
          onClose={close}
        >
          <BodyS>
            Квартира {view.apartmentNumber} вернётся в «Отгружен». Пломба и фото не меняются,
            повторная упаковка не требуется.
          </BodyS>
          <ServiceTextArea
            label="Комментарий: что выполнено (обязательно)"
            id="serviceCompletion"
            rows={4}
            maxLength={SERVICE_TEXT_MAX}
            value={dialog.completion}
            onChange={(event) => setDialog({ ...dialog, completion: event.target.value })}
          />
        </ServiceModal>
      )}
      <div role="status" aria-live="polite" className={toast ? 'shipments-toast' : undefined}>
        {toast}
      </div>
    </section>
  );
}
