import { Breadcrumbs } from '@salutejs/sdds-serv';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Badge, BodyS, Button, H4, H5 } from '@salutejs/sdds-serv';
import { VersionDecision } from './VersionDecision.jsx';
import { SelfAssignment } from './SelfAssignment.jsx';
import { ReturnPanel } from './returns/ReturnPanel.jsx';
import { TechnicianSession } from './TechnicianSession.jsx';
import { templateStateLabel } from './presentation.mjs';
import { LayoutNotices } from './templates/LayoutNotices.jsx';
import './templates/layout-notices.css';
import { ServicePanel } from './shipments_service/ServicePanel.jsx';
import { ApartmentParamsDialog } from './registry/ApartmentParamsDialog.jsx';
import { apartmentMeta, engineerCapable } from './registry/apartment-params.mjs';
import { ServiceAssignWorker } from './shipments_service/ServiceAssignWorker.jsx';
import { ArchiveCard } from './archive/ArchiveCard.jsx';
import { ChangeWorkPanel } from './change_work/ChangeWorkPanel.jsx';
import { StageSessionControls } from './HeadStagePanel.jsx';

// Отдельная сервисная заявка тоже отражается в workCase (kind 'service' без workId), но
// это не работа по изменению версии: её показывает блок «Сервис».
const changeCase = (apartment) =>
  apartment.workCase && (apartment.workCase.kind !== 'service' || apartment.workCase.workId)
    ? apartment.workCase
    : null;

export function ApartmentPanel({
  apartment,
  model,
  role,
  service,
  responsibleStrip = null,
  onServiceChanged,
  onClose,
  toast,
}) {
  const heading = useRef(null);
  const [previous, setPrevious] = useState(false);
  const [params, setParams] = useState(false);
  const [about, setAbout] = useState(false);
  const technician = role === 'tech' && !apartment.resident && !previous;
  const actorId = model.registry.session?.actorId;
  const canPause =
    !previous &&
    !apartment.resident &&
    !apartment.shipped &&
    !apartment.sealed &&
    actorId &&
    model.registry.technician?.work &&
    apartment.worker === actorId &&
    apartment.started;
  // Право инженера сервер считает по всем ролям аккаунта (capabilities.apartments); основная роль
  // клиента права не расширяет. proto has('engineer'): внешний ID видят инженер и администратор.
  // Архивный снимок (proto readySnapshotView) — только чтение.
  const engineer =
    model.registry.capabilities?.[role]?.apartments === true &&
    engineerCapable(model.registry.session);
  const developer = role === 'dev' || role === 'manager';
  const editable =
    !developer && !previous && engineer && !apartment.resident && apartment.paramsEditable === true;
  const showExternalId = !developer && (engineer || role === 'admin');
  useEffect(() => {
    const trigger = document.activeElement;
    const root = document.getElementById('root');
    const wasInert = root?.inert;
    const previousAriaHidden = root?.getAttribute('aria-hidden');
    const overflow = document.body.style.overflow;
    if (root) root.inert = true;
    document.body.style.overflow = 'hidden';
    heading.current?.focus();
    if (root) root.setAttribute('aria-hidden', 'true');
    return () => {
      if (root) {
        root.inert = wasInert;
        if (previousAriaHidden === null) root.removeAttribute('aria-hidden');
        else root.setAttribute('aria-hidden', previousAriaHidden);
      }
      document.body.style.overflow = overflow;
      if (trigger?.isConnected) trigger.focus();
    };
  }, []);
  useEffect(() => {
    function escape(event) {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !document.querySelector('[role="tree"]')
      ) {
        onClose();
      }
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [onClose]);
  const target = apartment.changeWork?.nextTarget?.template || apartment.changeWork?.target;
  const snapshotAction =
    !apartment.resident && apartment.hasReadySnapshot ? (
      <Button
        view="secondary"
        size="m"
        text={previous ? 'К текущей карточке' : 'Последнее готовое состояние'}
        onClick={() => setPrevious(!previous)}
      />
    ) : null;
  const sharesServiceBar = service && apartment.shipped && !apartment.resident && !previous;
  return createPortal(
    <section
      role="dialog"
      aria-modal="true"
      aria-labelledby="apartment-heading"
      className={technician ? 'installer-dialog' : undefined}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 30,
        width: '100%',
        height: '100dvh',
        overflow: 'auto',
        background: 'var(--background-primary)',
        color: 'var(--text-primary)',
      }}
    >
      <div
        key={apartment.id}
        className="apartment-panel"
        style={{ height: 'auto', maxHeight: 'none', overflowY: 'visible' }}
      >
        <div className="panel-heading">
          <div className="apartment-intro">
            {technician ? (
              <Breadcrumbs
                aria-label="Путь квартиры"
                size="s"
                separator="/"
                items={[
                  { title: model.object?.name || 'Объект', onClick: onClose },
                  { title: 'Квартира ' + apartment.number },
                ]}
              />
            ) : (
              <BodyS className="muted">
                {apartment.resident || previous ? 'Архивный снимок' : 'Карточка квартиры и наладки'}
              </BodyS>
            )}
            <H4 id="apartment-heading" ref={heading} role="heading" aria-level={2} tabIndex={-1}>
              Квартира {apartment.number}
            </H4>
            <BodyS className="muted apartment-meta">{apartmentMeta(apartment)}</BodyS>
            <BodyS className="muted">
              KIT-{apartment.number}
              {technician && apartment.tpl && (
                <>
                  {' '}
                  · {apartment.templateLabel}{' '}
                  <button
                    type="button"
                    className="inline-link"
                    aria-expanded={about}
                    onClick={() => setAbout(!about)}
                  >
                    О шаблоне
                  </button>
                </>
              )}
              {showExternalId && apartment.externalId ? ' · ID ' + apartment.externalId : ''}
            </BodyS>
            {about && technician && (
              <div className="installer-template">
                <strong>{apartment.templateLabel}</strong> · Версия {apartment.version}
                <ul>
                  {(apartment.snapshot?.rooms || []).map((r) => (
                    <li key={r.id}>{r.name}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <div className="actions">
            {technician && (
              <div className="installer-status">
                <div>
                  <Badge text={apartment.kitLabel} appearance="transparent" size="s" />
                  <Badge text={apartment.deliveryLabel} view="secondary" size="s" />
                </div>
                <small>Наладчик: {apartment.workerLabel || 'Не назначен'}</small>
              </div>
            )}
            {canPause && (
              <StageSessionControls
                key={actorId + apartment.id}
                apartment={apartment}
                model={model}
                role={role}
                actorId={actorId}
              />
            )}
            {/* proto canEditApartmentParams: только решение сервера (paramsEditable). */}
            {editable && (
              <Button
                view="secondary"
                text="Параметры квартиры"
                disabled={model.busy}
                onClick={() => setParams(true)}
              />
            )}
            <Button
              size="s"
              view={technician ? 'clear' : 'secondary'}
              text="Вернуться в реестр"
              onClick={onClose}
            />
          </div>
        </div>
        {/* Живая полоса ответственного не выводится в архиве и замороженном снимке. */}
        {!apartment.resident && !previous && responsibleStrip}
        {model.error && (
          <BodyS role="alert" className="feedback problem">
            {model.error}
          </BodyS>
        )}
        {model.notice && (
          <BodyS role="status" className="feedback">
            {model.notice}
          </BodyS>
        )}
        {!apartment.resident &&
          !apartment.shipped &&
          !['dev', 'manager'].includes(role) &&
          ((apartment.sealed && ['admin', 'rp'].includes(role)) ||
            apartment.manualReturnActive) && (
            <ReturnPanel key={apartment.id} apartment={apartment} model={model} />
          )}
        {!sharesServiceBar && snapshotAction}
        {apartment.resident || previous ? (
          <ArchiveCard
            id={apartment.id}
            readArchive={model.readArchive}
            revision={model.registry.revision}
          />
        ) : (
          <>
            <LayoutNotices
              notices={apartment.layoutNotices}
              busy={model.busy}
              onDismiss={model.dismissLayoutNote}
            />
            {service && apartment.shipped && (
              <ServicePanel
                key={`${service.actorId}:${apartment.id}`}
                secondaryAction={snapshotAction}
                api={service.api}
                role={role}
                actorId={service.actorId}
                displayName={service.displayName}
                objectId={service.objectId}
                apartmentId={apartment.id}
                revision={model.registry.revision}
                onChanged={() => {
                  model.refresh();
                  // Вкладки/счётчики застройщика зависят от проекции приглашений (handoff).
                  onServiceChanged?.();
                }}
                renderAssignWorker={() => (
                  <ServiceAssignWorker
                    model={model}
                    role={role}
                    apartment={apartment}
                    workers={model.registry.workers}
                  />
                )}
              />
            )}
            {!technician && (
              <section className="facts" aria-label="Фактический комплект">
                <H5 role="heading" aria-level={3}>
                  Фактический комплект
                </H5>
                <BodyS className="kit-template-name">{apartment.templateLabel}</BodyS>
                <dl>
                  <div>
                    <dt>Версия</dt>
                    <dd>{apartment.tpl ? `v${apartment.version}` : 'Не назначена'}</dd>
                  </div>
                  <div>
                    <dt>Комплект</dt>
                    <dd>{apartment.kitLabel}</dd>
                  </div>
                  <div>
                    <dt>Отгрузка</dt>
                    <dd>{apartment.deliveryLabel}</dd>
                  </div>
                  <div>
                    <dt>Исполнитель</dt>
                    <dd>{apartment.workerLabel}</dd>
                  </div>
                </dl>
              </section>
            )}
            {(!technician || apartment.changeWork) && (
              <section className="planned-work" aria-label="Состояние изменений">
                <H5 role="heading" aria-level={3}>
                  {changeCase(apartment) ? 'Назначенные работы' : 'Изменение версии'}
                </H5>
                <Badge text={templateStateLabel(apartment)} appearance="transparent" size="l" />
                {target && (
                  <BodyS className="muted target-summary">
                    Целевая конфигурация: {target.name} · v{target.version}
                  </BodyS>
                )}
                <VersionDecision
                  key={`${role}:${apartment.id}:${model.registry.revision}`}
                  model={model}
                  apartment={apartment}
                  role={role}
                />
                <ChangeWorkPanel model={model} apartment={apartment} role={role} />
              </section>
            )}
            <TechnicianSession
              model={model}
              role={role}
              workers={model.registry.workers}
              busy={model.busy}
              onChange={model.invalidate}
            >
              {(actorId) => (
                <SelfAssignment
                  key={`self:${role}:${actorId}:${apartment.id}:${model.registry.revision}`}
                  model={model}
                  apartment={apartment}
                  role={role}
                  quickClaim={model.registry.technician.quickClaim}
                  actorId={actorId}
                />
              )}
            </TechnicianSession>
          </>
        )}
      </div>
      {params && editable && (
        <ApartmentParamsDialog
          key={`${apartment.id}:${model.registry.revision}`}
          apartment={apartment}
          revision={model.registry.revision}
          role={role}
          run={model.runApi}
          error={model.error}
          onClose={() => setParams(false)}
          onDone={(message) => {
            setParams(false);
            toast?.(message);
          }}
        />
      )}
    </section>,
    document.body,
  );
}
