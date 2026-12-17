import { Breadcrumbs } from '@salutejs/sdds-serv';
import React, { useEffect, useRef, useState } from 'react';
import { BodyS, Button, H4, Note } from '@salutejs/sdds-serv';
import { AssemblyWorkspace } from './AssemblyWorkspace.jsx';
import { emptyCompositionText } from './api/assembly-start.ts';
import { useApartmentWorkspace } from './useApartmentWorkspace.ts';
import { NegativeNotice } from './notify.jsx';
import { ReturnToWork } from './returns/ReturnToWork.jsx';
import { ServicePanel } from './shipments_service/ServicePanel.jsx';
import { WorkArchiveLink } from './archive/WorkArchive.jsx';
import { ApartmentParamsDialog } from './registry/ApartmentParamsDialog.jsx';
import { DeleteApartmentDialog } from './registry/DeleteApartmentDialog.jsx';
import { DangerButton } from './DangerButton.jsx';
import { deleteApartmentTexts } from './registry/apartment-delete.ts';
import { apartmentMeta } from './registry/apartment-params.ts';
import { ServiceAssignWorker } from './shipments_service/ServiceAssignWorker.jsx';

import { StageSessionControls } from './HeadStagePanel.jsx';
import { ResumeBlockerNotice } from './ResumeBlockerNotice.jsx';
import { kitBadges, templateStateOf } from './registry-view.ts';
import { DeliveryBadge, KitStatusBadges } from './KitStatusBadges.jsx';
import { AssigneeName } from './ui/Unassigned.jsx';
import { formatCompactDate } from './cabinet-dates.ts';
import { AssignTemplate } from './registry/AssignTemplate.jsx';
import { ASSIGN_TEMPLATE_TEXTS, withoutTemplate } from './templates/assignment.ts';

// Ответ по Р-130/Р-131: причина возврата видна наладчику, пока этап не пройден заново.
const RETURN_NOTICE_LABEL = Object.freeze({ assembly: 'Возврат в работу', service: 'Сервис' });

export function ApartmentPanel({
  apartment,
  model,
  role,
  service,
  responsibleStrip = null,
  onServiceChanged,
  onClose,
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
  // Р-134: право реестра (capabilities.worker) и ответ API ЛК – доступно или причина отказа.
  const assignWorker =
    model.registry.capabilities?.[role]?.worker === true &&
    workspace &&
    (workspace.allowedActions.includes('assignWorker') || Boolean(workspace.blockers.assignWorker));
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
  const serviceBlock =
    Boolean(service) &&
    apartment.shipped &&
    !apartment.resident &&
    kitBadges(apartment).some((badge) => badge.text === 'Сервис');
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
              {/* Р-134: в сервисе наладчика назначает блок «Сервис» – кнопка не дублируется. */}
              {!serviceBlock && assignWorker && (
                <div className="installer-assign-worker">
                  <ServiceAssignWorker
                    model={model}
                    role={role}
                    apartment={apartment}
                    workers={model.registry.workers}
                    reason={workspace.blockers.assignWorker || ''}
                  />
                </div>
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
