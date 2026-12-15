import React from 'react';
import { Badge } from '@salutejs/sdds-serv';
import { deliveryBadge, INFO_BADGE, kitBadges, STATUS_BADGE_SIZE } from './registry-view.ts';

/**
 * Бейджи статуса комплекта: реестр, карточка квартиры, отгрузки, «Работы» и диалоги. Цвет и
 * текст — kitBadges, размер — как основные бейджи таблиц (STATUS_BADGE_SIZE).
 */
export function KitStatusBadges({ row, className = 'registry-badges', title }) {
  return (
    <div className={className} role="group" aria-label="Статус комплекта" title={title}>
      {kitBadges(row).map((badge) => (
        <StatusBadge key={badge.key} badge={badge} />
      ))}
    </div>
  );
}

export function DeliveryBadge({ row, className }) {
  return <StatusBadge badge={deliveryBadge(row)} className={className} />;
}

export function StatusBadge({ badge, className }) {
  return (
    <Badge
      size={STATUS_BADGE_SIZE}
      view={badge.view === 'info' ? 'default' : badge.view}
      {...(badge.view === 'info' ? INFO_BADGE : {})}
      appearance="transparent"
      text={badge.text}
      className={['status-badge', className].filter(Boolean).join(' ')}
      data-status-badge={badge.key}
      data-view={badge.view}
    />
  );
}
