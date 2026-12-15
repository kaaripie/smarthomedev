import React from 'react';
import { Button } from '@salutejs/sdds-serv';

/**
 * Единый размер кнопок в строках таблиц ЛК: SDDS Button xxs (24 px, как бейджи статусов).
 * Один источник для реестра квартир всех ролей, шаблонов и пользователей – размер не задаётся
 * локально. Проверка: e2e visual-badge-scale.
 */
export const TABLE_BUTTON_SIZE = 'xxs';

/** Кнопка действия в строке таблицы: SDDS Button secondary размера TABLE_BUTTON_SIZE. */
export function TableButton({ view = 'secondary', ...props }) {
  return <Button {...props} view={view} size={TABLE_BUTTON_SIZE} />;
}
