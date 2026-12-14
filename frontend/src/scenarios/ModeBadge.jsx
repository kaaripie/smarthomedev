import React from 'react';
import { Badge } from '@salutejs/sdds-serv';
import { MODE, modeBadgeLabel } from './texts.ts';

/** Мини-бейдж режима сценария (scenarioSmallBadge): «Локальный» / «Онлайн». */
export function ModeBadge({ mode }) {
  const local = mode === MODE.LOCAL;
  return (
    <span
      className={'sc-mode ' + (local ? 'local' : 'online')}
      data-mode={local ? 'local' : 'online'}
    >
      <Badge
        text={modeBadgeLabel(mode)}
        view={local ? 'default' : 'accent'}
        appearance="transparent"
        size="s"
      />
    </span>
  );
}
