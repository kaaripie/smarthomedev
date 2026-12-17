import React from 'react';
import { Button, Notification } from '@salutejs/sdds-serv';
import LockOutline from '@salutejs/sdds-icons/16/LockOutline';
import { outlineSolidSecondary, textPrimary } from '@salutejs/sdds-themes/tokens/sdds_serv';
import { EDITOR_LOCK_TEXT } from './editor-lock.ts';

// Р-133: черновик правит один инженер. Остальные видят, кто редактирует, и работают на чтение;
// администратор снимает чужую блокировку вручную (capabilities.releaseLock от сервера).
export function EditorLockNotice({ lock, canRelease, busy, onRelease }) {
  if (!lock || lock.own) return null;
  return (
    <Notification
      className="te-lock-notice"
      role="status"
      aria-label={EDITOR_LOCK_TEXT.notice(lock.holderName)}
      view="default"
      size="xs"
      layout="horizontal"
      icon={<LockOutline aria-hidden="true" color="var(--text-secondary)" />}
      iconPlacement="left"
      showCloseIcon={false}
      textColor={textPrimary}
      width="100%"
      maxWidth="100%"
      style={{
        '--plasma-notification-border-width': '1px',
        '--plasma-notification-border-color': outlineSolidSecondary,
      }}
      title={EDITOR_LOCK_TEXT.notice(lock.holderName)}
      actions={
        canRelease ? (
          <Button
            size="s"
            view="secondary"
            text={EDITOR_LOCK_TEXT.release}
            disabled={busy}
            onClick={onRelease}
          />
        ) : null
      }
    >
      {EDITOR_LOCK_TEXT.readOnly}
    </Notification>
  );
}
