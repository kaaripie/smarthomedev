import { Breadcrumbs } from '@salutejs/sdds-serv';
import React, { useEffect, useRef, useState } from 'react';
import { Badge, BodyS, Button, H4, H5, Note } from '@salutejs/sdds-serv';
import { VersionDecision } from './VersionDecision.jsx';
import { AssemblyWorkspace } from './AssemblyWorkspace.jsx';
import { emptyCompositionText } from './api/assembly-start.ts';
import { useApartmentWorkspace } from './useApartmentWorkspace.ts';
import { NegativeNotice } from './notify.jsx';
import { ReturnToWork } from './returns/ReturnToWork.jsx';
import { templateStateLabel } from './presentation.ts';
import { LayoutNotices } from './templates/LayoutNotices.jsx';
import './templates/layout-notices.css';
import { ServicePanel } from './shipments_service/ServicePanel.jsx';
import { WorkArchiveLink } from './archive/WorkArchive.jsx';
import { ApartmentParamsDialog } from './registry/ApartmentParamsDialog.jsx';
import { DeleteApartmentDialog } from './registry/DeleteApartmentDialog.jsx';
import { DangerButton } from './DangerButton.jsx';
import { deleteApartmentTexts } from './registry/apartment-delete.ts';
import { apartmentMeta } from './registry/apartment-params.ts';
import { ServiceAssignWorker } from './shipments_service/ServiceAssignWorker.jsx';

import { ChangeWorkPanel } from './change_work/ChangeWorkPanel.jsx';
import { StageSessionControls } from './HeadStagePanel.jsx';
import { ResumeBlockerNotice, VERSION_DECISION_ANCHOR } from './ResumeBlockerNotice.jsx';
import { WorkBasis } from './WorkBasis.jsx';
import { kitBadges, templateStateOf } from './registry-view.ts';
import { DeliveryBadge, KitStatusBadges } from './KitStatusBadges.jsx';
import { AssigneeName } from './ui/Unassigned.jsx';
import { formatCompactDate } from './cabinet-dates.ts';
import { AssignTemplate } from './registry/AssignTemplate.jsx';
import { ASSIGN_TEMPLATE_TEXTS, withoutTemplate } from './templates/assignment.ts';

// Ответ по Р-130/Р-131: причина возврата видна наладчику, пока этап не пройден заново.
const RETURN_NOTICE_LABEL = Object.freeze({ assembly: 'Возврат в работу', service: 'Сервис' });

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
  onAssign,
  onOpenApartment,
  toast,
}) {
  const heading = useRef(null);
  const [params, setParams] = useState(false);
  const [removal, setRemoval] = useState(false);
  const {
    data: workspace,
    error,
    scope,
    hasComposition,
  } = useApartmentWorkspace(model, apartment.id);
  const actorId = model.registry.session.actorId;
  const editable = workspace?.allowedActions.includes('editParameters');
  // Р-03: кнопку удаления выдаёт только сервер (К1, К2, право инженера).
  const deletable = workspace?.allowedActions.includes('deleteApartment');
  const sessionAction = apartment.paused ? 'resume' : 'pause';
  const canPause =
    workspace &&
    (workspace.allowedActions.includes(sessionAction) || workspace.blockers[sessionAction]);
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [apartment.id]);
  useEffect(() => {
    function escape(event) {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        heading.current?.closest('section')?.contains(event.target) &&
        !document.querySelector('[role="tree"], [aria-modal="true"]')
      ) {
        onClose();
      }
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [onClose]);
  const target = apartment.changeWork?.nextTarget?.template || apartment.changeWork?.target;
  const serviceBlock =
    Boolean(service) &&
    apartment.shipped &&
    !apartment.resident &&
    kitBadges(apartment).some((badge) => badge.text === 'Сервис');
  const basis = workspace?.workBasis || [];
  return (
    <section aria-labelledby="apartment-heading" className="installer-dialog">
      <div
        key={apartment.id}
        className="apartment-panel"
        style={{ height: 'auto', maxHeight: 'none', overflowY: 'visible' }}
      >
        <div className="panel-heading">
          <div className="apartment-intro">
            <Breadcrumbs
              aria-label="Путь квартиры"
              size="s"
              separator="/"
              items={[
                { title: model.object?.name || 'Объект', onClick: onClose },
                { title: 'Квартира ' + apartment.number },
              ]}
            />

            <H4 id="apartment-heading" ref={heading} role="heading" aria-level={2} tabIndex={-1}>
              Квартира {apartment.number}
            </H4>
            <BodyS className="muted apartment-meta">
              {[apartmentMeta(apartment), `KIT-${apartment.number}`].filter(Boolean).join(' · ')}
              {workspace?.template && (
                <>
                  {' '}
                  · {workspace.template}
                  {workspace.version && (
                    <>
                      {' '}
                      · <span>v{workspace.version}</span>
                    </>
                  )}
                </>
              )}
              {workspace?.externalId ? ' · ID ' + workspace.externalId : ''}
            </BodyS>
            {/* Факты передачи жителю – в шапке квартиры, вне карточки наладки (Р-05). */}
            {workspace?.handoff && (
              <BodyS className="muted apartment-handoff" role="note" aria-label="Передача жителю">
                {[
                  'Комплект принят жителем',
                  workspace.handoff.receivedAt && formatCompactDate(workspace.handoff.receivedAt),
                  workspace.handoff.responsible &&
                    'Ответственный при передаче: ' + workspace.handoff.responsible,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </BodyS>
            )}
          </div>
          <div className="actions">
            <WorkArchiveLink model={model} role={role} row={apartment} />
            <div className="installer-status">
              <div>
                <KitStatusBadges row={apartment} className="installer-kit-badges" />
                <DeliveryBadge row={apartment} className="installer-delivery-badge" />
              </div>
              {/* В сервисе наладчика заявки называет и назначает блок «Сервис». */}
              {!serviceBlock && (
                <small>
                  Наладчик: <AssigneeName name={workspace?.worker} />
                </small>
              )}
            </div>
            {canPause && (
              <StageSessionControls
                key={actorId + apartment.id}
                apartment={apartment}
                model={model}
                role={role}
                reason={workspace.blockers[sessionAction] || ''}
                showReason={!workspace.resumeBlocker}
                actorId={actorId}
              />
            )}
            {workspace?.returnPanel && (
              <ReturnToWork
                key={apartment.id + ':' + actorId}
                apartment={apartment}
                model={model}
              />
            )}
            {editable && (
              <Button
                size="s"
                view="secondary"
                text="Параметры квартиры"
                disabled={model.busy}
                onClick={() => setParams(true)}
              />
            )}
            {deletable && (
              <DangerButton
                size="s"
                text={deleteApartmentTexts.action}
                disabled={model.busy}
                onClick={() => setRemoval(true)}
              />
            )}
            <Button size="s" view="secondary" text="Вернуться в реестр" onClick={onClose} />
          </div>
        </div>
        {error && <NegativeNotice text={error} />}
        {!workspace && !error && <p role="status">Загрузка карточки наладки…</p>}
        {basis.length > 0 && <WorkBasis items={basis} />}
        {workspace?.returnNotice && (
          <Note
            className="return-notice"
            role="status"
            size="xs"
            view="info"
            aria-label={'Уведомление: ' + RETURN_NOTICE_LABEL[workspace.returnNotice.kind]}
            text={
              RETURN_NOTICE_LABEL[workspace.returnNotice.kind] +
              ': ' +
              workspace.returnNotice.reason
            }
          />
        )}
        {workspace?.resumeBlocker && (
          <ResumeBlockerNotice
            blocker={workspace.resumeBlocker}
            action={workspace.resumeBlockerAction}
            role={role}
            decisionAvailable={
              apartment.templateState?.key === 'decision' &&
              model.registry.capabilities?.[role]?.versionDecision === true
            }
            onAssign={
              model.registry.capabilities?.[role]?.worker && onAssign
                ? () => onAssign(apartment.id)
                : null
            }
            onOpenApartment={onOpenApartment}
          />
        )}
        {workspace &&
          !hasComposition &&
          // Без шаблона – «Шаблон не назначен» (инженеру – с кнопкой назначения);
          // назначенный шаблон без состава – прежняя строка о пустом снимке.
          (withoutTemplate(apartment) && model.registry.capabilities?.[role]?.template === true ? (
            <AssignTemplate model={model} role={role} apartment={apartment} />
          ) : (
            <BodyS>
              {templateStateOf(apartment).key === 'none'
                ? ASSIGN_TEMPLATE_TEXTS.none
                : emptyCompositionText}
            </BodyS>
          ))}
        {hasComposition && (
          <>
            {/* Живая полоса ответственного не выводится в архиве и замороженном снимке. */}
            {!apartment.resident && responsibleStrip}
            {!apartment.resident && (
              <>
                <LayoutNotices
                  notices={apartment.layoutNotices}
                  busy={model.busy}
                  onDismiss={model.dismissLayoutNote}
                />
                {service && apartment.shipped && (
                  <ServicePanel
                    key={`${service.actorId}:${apartment.id}`}
                    api={service.api}
                    role={role}
                    actorId={service.actorId}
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
                {(changeCase(apartment) ||
                  apartment.changeWork ||
                  apartment.templateState?.key === 'decision') && (
                  <section
                    className="planned-work"
                    aria-label="Состояние изменений"
                    id={VERSION_DECISION_ANCHOR}
                    tabIndex={-1}
                  >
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
                    <ChangeWorkPanel
                      model={model}
                      apartment={apartment}
                      role={role}
                      showReason={!basis.some((item) => item.kind === 'change')}
                    />
                  </section>
                )}
              </>
            )}
            {workspace && (
              <AssemblyWorkspace
                key={scope}
                workspace={workspace}
                apartment={apartment}
                model={model}
                role={role}
                actorId={actorId}
              />
            )}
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
          onClose={() => setParams(false)}
          onDone={(message) => {
            setParams(false);
            toast?.(message);
          }}
        />
      )}
      {removal && deletable && (
        <DeleteApartmentDialog
          key={`${apartment.id}:${model.registry.revision}`}
          apartment={apartment}
          revision={model.registry.revision}
          role={role}
          run={model.runApi}
          onClose={() => setRemoval(false)}
          onFailed={() => {
            setRemoval(false);
            model.refresh();
          }}
          onDone={(message) => {
            setRemoval(false);
            onClose();
            toast?.(message);
          }}
        />
      )}
    </section>
  );
}
