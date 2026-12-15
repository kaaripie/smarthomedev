import React from 'react';
import { BodyM, Button } from '@salutejs/sdds-serv';
import { ConfirmButton } from '../DangerButton.jsx';
import { CabinetModal } from './CabinetModal.jsx';
import './confirm-dialog.css';

/**
 * Подтверждение необратимого или опасного действия: заголовок-вопрос, пояснение, «Отмена» и
 * кнопка действия (ConfirmButton: danger – общий стиль опасных кнопок, иначе accent).
 * Поверхность – общая CabinetModal; фокус по умолчанию – на «Отмена».
 */
export function ConfirmDialog({
  id,
  title,
  text,
  children,
  cancelLabel,
  confirmLabel,
  danger = true,
  busy = false,
  disabled = false,
  onConfirm,
  onClose,
}) {
  return (
    <CabinetModal
      id={id}
      title={title}
      onClose={busy ? () => {} : onClose}
      className="cab-confirm"
      bodyClassName="cab-confirm-body"
      footerClassName="cab-confirm-footer"
      footer={
        <>
          <Button
            size="s"
            view="secondary"
            text={cancelLabel}
            disabled={busy}
            onClick={onClose}
            autoFocus
          />
          <ConfirmButton
            size="s"
            danger={danger}
            text={confirmLabel}
            isLoading={busy}
            disabled={disabled || busy}
            onClick={onConfirm}
          />
        </>
      }
    >
      {text ? <BodyM>{text}</BodyM> : null}
      {children}
    </CabinetModal>
  );
}
