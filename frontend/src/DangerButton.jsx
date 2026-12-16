import React, { useContext } from 'react';
import { Button } from '@salutejs/sdds-serv';
import { CardReadOnly } from './card-readonly.jsx';
import './danger-button.css';

/**
 * Опасное действие («Удалить…», «Расформировать…», «Отозвать…»): единый стиль прототипа.
 * Заливка вторичной кнопки SDDS (view="secondary"), текст и иконка – критический токен,
 * при наведении – лёгкий критический оттенок фона. Локальные переопределения не нужны.
 */
export function DangerButton({ className = '', ...props }) {
  // Р-05: в карточке наладки только для чтения действий нет.
  if (useContext(CardReadOnly)) return null;
  return (
    <Button {...props} view="secondary" className={('cab-danger-button ' + className).trim()} />
  );
}

/** Кнопка подтверждения диалога: опасная или акцентная. */
export function ConfirmButton({ danger, ...props }) {
  return danger ? <DangerButton {...props} /> : <Button {...props} view="accent" />;
}

/**
 * Пауза и продолжение работы во всех контекстах (сборка, головные устройства,
 * сервис): «Приостановить…» — опасное действие (DangerButton), «Продолжить…»/«Возобновить» —
 * основное (view="accent").
 */
export function SessionButton({ paused, ...props }) {
  if (useContext(CardReadOnly)) return null;
  return paused ? <Button {...props} view="accent" /> : <DangerButton {...props} />;
}
