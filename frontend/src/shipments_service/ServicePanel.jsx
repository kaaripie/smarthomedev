import { notifyFailure } from '../notice-channel.mjs';
import { NegativeNotice } from '../notify.jsx';
// Сервисная заявка в карточке квартиры (UC-18). Эталон – прототип v8.12: serviceBannerHTML,
// serviceHistory, requestService, decideService, withdrawServiceRequest, startServiceWork,
// completeServicePrompt. Права, блокеры и доступные действия вычисляет сервер ЛК
// (getApartmentService → allowedActions/blockers); компонент их только показывает.
import { RegistrySelect } from '../registry/RegistrySelect.jsx';
import { CabinetDisclosure } from '../CabinetData.jsx';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, BodyS, Button, Checkbox, H4, Modal, TextArea } from '@salutejs/sdds-serv';
import { pauseReasons, workTypes } from '../returns/episode.mjs';
import { SERVICE_TEXT_MAX, serviceTexts, servicePlaces } from './service-rules.mjs';
import './shipments.css';
import './service.css';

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

let keySequence = 0;
const newKey = () => globalThis.crypto?.randomUUID?.() || `srv-${Date.now()}-${++keySequence}`;

// Цвета прототипа: синий – «В работе», зелёный – «Подтверждена», янтарный – иначе.
function statusTone(request) {
  if (request.status === 'Работы начаты') return 'blue';
  if (request.status === 'Подтверждена') return 'green';
  return 'amber';
}

function ServiceModal({ id, title, children, submit, busy, danger, onSubmit, onClose }) {
  return (
    <Modal id={id} opened withBlur closeOnEsc closeOnOverlayClick={false} onClose={onClose}>
      <section
        className="shipments-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
      >
        <H4 id={`${id}-title`} role="heading" aria-level={2}>
          {title}
        </H4>
        <div className="shipments-modal-body">{children}</div>
        <div className="shipments-modal-footer">
          <Button size="s" view="secondary" text="Закрыть" disabled={busy} onClick={onClose} />
          <Button
            size="s"
            view={danger ? 'critical' : 'accent'}
            text={submit}
            disabled={busy}
            onClick={onSubmit}
          />
        </div>
      </section>
    </Modal>
  );
}

function ServiceTextArea({ label, ...props }) {
  return <TextArea label={label} aria-label={label} labelPlacement="outer" {...props} />;
}

function ServiceBanner({ request, view, actions, renderAssignWorker }) {
  const allowed = new Set(request.allowedActions);
  const approved = request.status === 'Подтверждена';
  const active = request.status === 'Работы начаты';
  const linked = Boolean(request.linkedWorkId);
  const approver =
    request.origin === 'Застройщик'
      ? serviceTexts.awaitingIntegrator
      : serviceTexts.awaitingDeveloper;
  const complete = request.blockers?.complete;
  return (
    <section className="service-banner" role="status" aria-label="Сервис">
      <div className="service-banner-head">
        <Badge text="Сервис" view="negative" size="s" />
        <b>{request.id}</b>
        <span className={`service-status service-status-${statusTone(request)}`}>
          {request.statusLabel}
        </span>
        {active && request.paused && (
          <Badge text="Работа приостановлена" view="default" appearance="transparent" size="s" />
        )}
        <span className="shipments-muted">
          Место: <b>{request.place}</b>
        </span>
      </div>
      <div className="service-banner-line">
        Передал: <b>{request.author?.name}</b> · {request.origin} · {attributionDate(request.at)}
      </div>
      <div className="service-banner-line">Причина: {request.problem}</div>
      {request.decision ? (
        <div className="service-banner-line">
          {request.decision.result === 'Подтверждена' ? 'Подтвердил' : 'Отклонил'}:{' '}
          <b>{request.decision.by?.name}</b> · {attributionDate(request.decision.at)}
          {request.decision.comment ? ` · ${request.decision.comment}` : ''}
        </div>
      ) : (
        <div className="service-banner-line shipments-muted">
          Ожидается решение: {approver}. До подтверждения работы начать нельзя.
        </div>
      )}
      <div className="service-banner-line">
        Наладчик: {request.worker?.name || 'Не назначен'}
        {active && request.startedAt
          ? ` · работа начата ${attributionDate(request.startedAt)}`
          : ''}
      </div>
      <div className="service-banner-line shipments-muted">
        Комплект у застройщика: повторная упаковка не требуется. Пройденные проверки сохраняются,
        пока не заменено затронутое устройство.
      </div>
      <div className="service-banner-actions">
        {allowed.has('approve') && (
          <Button
            size="s"
            view="accent"
            text="Подтвердить"
            onClick={() => actions.decide('approve')}
          />
        )}
        {allowed.has('reject') && (
          <Button
            size="s"
            view="critical"
            text="Отклонить"
            onClick={() => actions.decide('reject')}
          />
        )}
        {allowed.has('withdraw') && (
          <Button size="s" view="critical" text="Отозвать заявку" onClick={actions.withdraw} />
        )}
        {allowed.has('assignWorker') &&
          renderAssignWorker?.({ apartmentId: view.apartmentId, worker: request.worker })}
        {approved && allowed.has('start') && (
          <Button
            size="s"
            view="accent"
            text="Начать работу по сервису"
            disabled={actions.busy}
            onClick={actions.start}
          />
        )}
        {approved && linked && (
          <span className="shipments-muted">
            Работы начинаются кнопкой «Начать работу по обновлению» ниже.
          </span>
        )}
        {approved && !allowed.has('start') && !request.worker && (
          <span className="shipments-muted">Назначьте наладчика.</span>
        )}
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
            <Button
              size="s"
              view="secondary"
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
              view="secondary"
              text="Продолжить работу"
              disabled={actions.busy || !allowed.has('resume')}
              onClick={actions.resume}
            />
          </span>
        )}
        {active && request.blockers?.resume && (
          <span className="shipments-muted">{request.blockers.resume.message}</span>
        )}
        {active && linked && (
          <span className="shipments-muted">
            Сервис завершится автоматически после всех работ по обновлению шаблона.
          </span>
        )}
      </div>
    </section>
  );
}

export function ServiceHistory({ history }) {
  if (!history?.length) return null;
  return (
    <CabinetDisclosure
      className="service-history"
      title={`История сервисных заявок · ${history.length}`}
    >
      {history.map((item) => (
        <div className="service-history-row" key={item.id}>
          <b>{item.id}</b> · {item.statusLabel} · {attributionDate(item.at)}
          <br />
          <span>{item.problem}</span>
          <small>
            Место: {item.place || '—'} · Передал: {item.author?.name}
            {item.decision
              ? ` · ${item.decision.result === 'Подтверждена' ? 'Подтвердил' : 'Отклонил'}: ${
                  item.decision.by?.name
                }, ${attributionDate(item.decision.at)}${item.decision.comment ? ` · ${item.decision.comment}` : ''}`
              : ''}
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
  displayName,
  objectId,
  apartmentId,
  showRequestButton = true,
  secondaryAction = null,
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
        {secondaryAction}
        <NegativeNotice text={error} />
      </section>
    );
  }
  if (!view) return secondaryAction;
  const open = view.open;
  const request = view.actions.requestService;

  const openCreate = () => {
    if (!request.allowed) return notifyFailure(request.blocker?.message);
    setDialog({ kind: 'create', problem: '', place: '', key: newKey() });
  };
  const submitCreate = () => {
    const problem = dialog.problem.trim();
    if (!problem) return notifyFailure(serviceTexts.noProblem);
    if (!servicePlaces.includes(dialog.place)) return notifyFailure(serviceTexts.noPlace);
    run('createServiceRequest', {
      apartmentId,
      problem,
      place: dialog.place,
      idempotencyKey: dialog.key,
    });
  };
  const submitDecision = () => {
    const comment = dialog.comment.trim();
    if (dialog.kind === 'reject' && !comment) return notifyFailure(serviceTexts.noRejectReason);
    run(dialog.kind === 'reject' ? 'rejectServiceRequest' : 'approveServiceRequest', {
      requestId: open.id,
      comment,
    });
  };
  const submitComplete = () => {
    const completion = dialog.completion.trim();
    if (!completion) return notifyFailure(serviceTexts.noCompletion);
    if (!dialog.workTypes.length) return notifyFailure('Укажите вид выполненных работ');
    run('completeServiceWork', { requestId: open.id, completion, workTypes: dialog.workTypes });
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
    decide: (kind) => setDialog({ kind, comment: '' }),
    withdraw: () => setDialog({ kind: 'withdraw' }),
    start: () => run('startServiceWork', { requestId: open.id }, { close: false }),
    pause: () => setDialog({ kind: 'pause', reason: '' }),
    resume: () => session('resume'),
    complete: () => {
      if (open.blockers?.complete) return notifyFailure(open.blockers.complete.message);
      setDialog({ kind: 'complete', completion: '', workTypes: open.workTypes || [] });
    },
  };
  const close = () => !busy && setDialog(null);

  return (
    <section className="service-panel" aria-label="Сервисные заявки">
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
            <Badge text="Сервис" view="negative" size="s" />
            <b>Открыт сервис</b>
          </div>
          <div className="service-banner-line shipments-muted">{serviceTexts.legacyOpen}</div>
        </section>
      )}
      {(secondaryAction || (showRequestButton && request.allowed)) && (
        <div className="service-request-action" role="group" aria-label="Действия с комплектом">
          {secondaryAction}
          {showRequestButton && request.allowed && (
            <Button size="s" view="accent" text="Передать в сервис" onClick={openCreate} />
          )}
        </div>
      )}
      <ServiceHistory history={view.history} />

      {dialog?.kind === 'create' && (
        <ServiceModal
          id="service-create"
          title={`Передать в сервис · квартира ${view.apartmentNumber}`}
          submit="Передать в сервис"
          busy={busy}
          onSubmit={submitCreate}
          onClose={close}
        >
          <BodyS className="shipments-muted">
            Автор: {view.author.name || displayName || actorId} · {view.author.origin}. Заявку
            подтверждает или отклоняет {view.author.decidedBy}.
          </BodyS>
          <ServiceTextArea
            label="Что нужно сделать (обязательно)"
            id="serviceReason"
            autoFocus
            rows={5}
            maxLength={SERVICE_TEXT_MAX}
            placeholder="Например: заменить выключатель S1 или перепроверить сценарии"
            value={dialog.problem}
            onChange={(event) => setDialog({ ...dialog, problem: event.target.value })}
          />
          <RegistrySelect
            label="Место выполнения работ (обязательно)"
            placeholder="Выберите место"
            value={dialog.place}
            options={[
              { value: '', label: 'Выберите место' },
              ...servicePlaces.map((place) => ({ value: place, label: place })),
            ]}
            onChange={(place) => setDialog({ ...dialog, place })}
          />
          <BodyS className="shipments-muted">
            До подтверждения заявки наладчик не сможет начать работу. Повторная упаковка не
            требуется.
          </BodyS>
        </ServiceModal>
      )}
      {(dialog?.kind === 'approve' || dialog?.kind === 'reject') && open && (
        <ServiceModal
          id="service-decision"
          title={`${dialog.kind === 'reject' ? 'Отклонить' : 'Подтвердить'} заявку ${open.id}`}
          submit={dialog.kind === 'reject' ? 'Отклонить' : 'Подтвердить'}
          danger={dialog.kind === 'reject'}
          busy={busy}
          onSubmit={submitDecision}
          onClose={close}
        >
          <BodyS>
            Квартира {view.apartmentNumber} · место: {open.place}
          </BodyS>
          <BodyS className="basis-text">{open.problem}</BodyS>
          <ServiceTextArea
            label={
              dialog.kind === 'reject'
                ? 'Обоснование отклонения (обязательно)'
                : 'Комментарий (необязательно)'
            }
            id="serviceDecisionComment"
            rows={4}
            maxLength={SERVICE_TEXT_MAX}
            value={dialog.comment}
            onChange={(event) => setDialog({ ...dialog, comment: event.target.value })}
          />
        </ServiceModal>
      )}
      {dialog?.kind === 'withdraw' && open && (
        <ServiceModal
          id="service-withdraw"
          title={`Отозвать заявку ${open.id}`}
          submit="Отозвать"
          danger
          busy={busy}
          onSubmit={() => run('withdrawServiceRequest', { requestId: open.id })}
          onClose={close}
        >
          <BodyS>Заявка будет закрыта без выполнения работ. История сохранится.</BodyS>
        </ServiceModal>
      )}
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
            Квартира {view.apartmentNumber} снова станет готовой. Повторная упаковка не требуется.
          </BodyS>
          <ServiceTextArea
            label="Что выполнено (обязательно)"
            id="serviceCompletion"
            rows={4}
            maxLength={SERVICE_TEXT_MAX}
            value={dialog.completion}
            onChange={(event) => setDialog({ ...dialog, completion: event.target.value })}
          />
          {workTypes.map((type) => (
            <Checkbox
              key={type}
              label={type}
              aria-label={type}
              checked={dialog.workTypes.includes(type)}
              disabled={open.workTypes?.includes(type)}
              onChange={() =>
                setDialog({
                  ...dialog,
                  workTypes: dialog.workTypes.includes(type)
                    ? dialog.workTypes.filter((t) => t !== type)
                    : [...dialog.workTypes, type],
                })
              }
            />
          ))}
        </ServiceModal>
      )}
      <div role="status" aria-live="polite" className={toast ? 'shipments-toast' : undefined}>
        {toast}
      </div>
    </section>
  );
}
