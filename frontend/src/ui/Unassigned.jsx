import React from 'react';
import { UNASSIGNED } from '../registry-view.ts';

/**
 * Исполнитель или наладчик: имя – основным цветом, «Не назначен» – вторичным (SDDS
 * --text-secondary, как «Не назначен» у ответственного менеджера), чтобы не сливаться с именами.
 * Один компонент для реестра всех ролей, отгрузок и карточки квартиры.
 */
export function AssigneeName({ name }) {
  return name && name !== UNASSIGNED ? name : <span className="unassigned">{UNASSIGNED}</span>;
}
