import React, { useState } from 'react';
import { BodyS, Button, Tooltip } from '@salutejs/sdds-serv';
import { CabinetModal } from './ui/CabinetModal.jsx';
import { ConfirmButton } from './DangerButton.jsx';
import { NegativeNotice } from './notify.jsx';
import { blockerHint } from './api/session-blockers.ts';
import './registry/registry.css';
import './replace-device.css';

export const REPLACE_TEXT = Object.freeze({
  action: 'Заменить устройство',
  position: 'Привязка, проверка и маркировка позиции сбросятся.',
  finish:
    'Следом сбросятся итоговые шаги, которые от неё зависят: «Проверка комплекта» и «Упаковка».',
  serviceFinish:
    'Следом нужно заново пройти «Проверку комплекта». Пройденные проверки других устройств сохраняются, упаковка и пломба повторно не требуются.',
  stale: 'Данные изменились. Закройте окно и откройте его снова.',
});

export const replaceTitle = (code) => `${REPLACE_TEXT.action} ${code}?`;
export const dependentsWarning = (code, codes) =>
  `Вместе с ${code} отвяжутся все его исполнительные устройства: ${codes.join(', ')}. У них сбросятся шаги сборки: привязка, настройки, проверки и маркировка.`;

/**
 * Кнопка «Заменить устройство» любой привязанной позиции. Без замены (replace.blocker) кнопка
 * неактивна, а подсказка называет структурную причину и того, кто её снимает. Кнопки без
 * реакции нет: активная всегда открывает подтверждение.
 */
export function ReplaceDeviceButton({ replace, busy, onClick }) {
  const [hover, setHover] = useState(false);
  const blocker = replace?.blocker || null;
  const hint = blocker
    ? blockerHint(REPLACE_TEXT.action, blocker)
    : replace
      ? ''
      : 'Заменить устройство нельзя: позиция не привязана.';
  const button = (
    <Button
      text={REPLACE_TEXT.action}
      view="clear"
      size="xs"
      disabled={busy || Boolean(hint)}
      onClick={onClick}
    />
  );
  if (!hint) return button;
  return (
    <Tooltip
      text={hint}
      opened={hover}
      placement="top"
      hasArrow
      maxWidth="20rem"
      trigger="none"
      target={
        <span
          className="replace-device-target"
          tabIndex={0}
          aria-label={hint}
          data-replace-blocker={blocker?.code || 'NOT_BOUND'}
          onMouseEnter={() => setHover(true)}
          onMouseLeave={() => setHover(false)}
          onFocus={() => setHover(true)}
          onBlur={() => setHover(false)}
        >
          {button}
        </span>
      }
    />
  );
}

/** Подтверждение замены: общий CabinetModal, опасное действие ConfirmButton(danger). */
export function ReplaceDeviceDialog({
  id,
  code,
  service,
  dependents = [],
  note = '',
  confirmText,
  stale,
  busy,
  onConfirm,
  onClose,
}) {
  return (
    <CabinetModal
      id={id}
      title={replaceTitle(code)}
      onClose={onClose}
      className="registry-modal"
      bodyClassName="registry-modal-body replace-device-body"
      footerClassName="registry-modal-footer"
      footer={
        <>
          <Button size="s" text="Отмена" view="secondary" disabled={busy} onClick={onClose} />
          <ConfirmButton
            danger
            size="s"
            text={confirmText}
            disabled={busy || stale}
            onClick={onConfirm}
          />
        </>
      }
    >
      <BodyS>{REPLACE_TEXT.position}</BodyS>
      {dependents.length > 0 && (
        <div className="replace-device-dependents" role="alert" aria-label="Зависимые устройства">
          <BodyS>{dependentsWarning(code, dependents)}</BodyS>
        </div>
      )}
      {note && <BodyS>{note}</BodyS>}
      <BodyS>{service ? REPLACE_TEXT.serviceFinish : REPLACE_TEXT.finish}</BodyS>
      {stale && <NegativeNotice text={REPLACE_TEXT.stale} />}
    </CabinetModal>
  );
}
