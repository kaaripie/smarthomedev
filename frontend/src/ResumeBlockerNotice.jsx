import React from 'react';
import { Button, Notification } from '@salutejs/sdds-serv';
import WarningTriangleFill from '@salutejs/sdds-icons/16/WarningTriangleFill';
import { outlineSolidSecondary, textPrimary } from '@salutejs/sdds-themes/tokens/sdds_serv';
import { resumeBlockerText } from './api/session-blockers.ts';

// Плашка карточки: почему приостановленный комплект нельзя продолжить и кто это снимает.
// Блокировку вычисляет сервер (workspace.resumeBlocker); кнопка действия — только роли,
// которая указана в resolver.roles, и только если действие доступно в этой карточке.
export function ResumeBlockerNotice({
  blocker,
  action: verb = 'resume',
  role,
  onAssign,
  onOpenApartment,
}) {
  if (!blocker) return null;
  const action = blocker.resolver.action;
  const own = blocker.resolver.roles.includes(role);
  let button = null;
  if (own && action?.kind === 'assignWorker' && onAssign)
    button = <Button size="s" view="secondary" text="Открыть назначение" onClick={onAssign} />;
  else if (own && action?.kind === 'openApartment' && onOpenApartment)
    button = (
      <Button
        size="s"
        view="secondary"
        text={`Открыть квартиру ${action.number}`}
        onClick={() => onOpenApartment(action.rowId)}
      />
    );
  return (
    <Notification
      className="resume-blocker"
      role="note"
      aria-label={verb === 'start' ? 'Начать нельзя' : 'Продолжить нельзя'}
      data-code={blocker.code}
      view="default"
      size="xs"
      layout="horizontal"
      icon={<WarningTriangleFill aria-hidden="true" color="var(--surface-warning, #f3a912)" />}
      iconPlacement="left"
      showCloseIcon={false}
      textColor={textPrimary}
      width="100%"
      maxWidth="100%"
      style={{
        '--plasma-notification-border-width': '1px',
        '--plasma-notification-border-color': outlineSolidSecondary,
      }}
      actions={button}
    >
      {resumeBlockerText(blocker, verb)}
    </Notification>
  );
}
