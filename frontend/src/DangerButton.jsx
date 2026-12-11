import React from 'react';
import { Button } from '@salutejs/sdds-serv';
import './danger-button.css';

/**
 * Опасное действие («Удалить…», «Расформировать…», «Отозвать…»): единый стиль прототипа.
 * Заливка вторичной кнопки SDDS (view="secondary"), текст и иконка – критический токен,
 * при наведении – лёгкий критический оттенок фона. Локальные переопределения не нужны.
 */
export function DangerButton({ className = '', ...props }) {
  return (
    <Button {...props} view="secondary" className={('cab-danger-button ' + className).trim()} />
  );
}

/** Кнопка подтверждения диалога: опасная или акцентная. */
export function ConfirmButton({ danger, ...props }) {
  return danger ? <DangerButton {...props} /> : <Button {...props} view="accent" />;
}
