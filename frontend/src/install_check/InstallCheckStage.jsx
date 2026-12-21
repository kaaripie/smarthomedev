import React from 'react';
import { BodyS, Card, Checkbox } from '@salutejs/sdds-serv';
import { FrozenDocuments } from '../archive/FrozenDocuments.jsx';
import { StatusBadge } from '../KitStatusBadges.jsx';
import { installBadgeText, installCheckTexts as texts } from './install-check.ts';

/**
 * Р-138: шаг «Проверка монтажа» стороны застройщика. Документация комплекта – тот же
 * комплектовочный документ снимка готовности, что на этапе «Упаковка».
 */
export function InstallCheckStage({ workspace, model }) {
  const check = workspace.installCheck;
  const hasDocument = workspace.stages.packing.allowedActions.includes('downloadKit');
  const toggle = () =>
    model.runApi((api) =>
      api.setInstallCheck({
        objectId: workspace.objectId,
        apartmentId: workspace.rowId,
        value: !check.checked,
        expectedRevision: model.registry.revision,
      }),
    );
  return (
    <Card orientation="vertical" className="installer-card install-check">
      <BodyS>{texts.description}</BodyS>
      <div className="install-check-document">
        <BodyS className="muted">{hasDocument ? texts.documentHint : texts.noDocument}</BodyS>
        {hasDocument && (
          <FrozenDocuments workspace={workspace} readArchive={model.readArchive} kind="document" />
        )}
      </div>
      <div className="install-check-confirm">
        <Checkbox
          label={texts.confirm}
          checked={check.checked}
          disabled={!check.allowed || model.busy}
          onChange={toggle}
        />
        {check.checked && (
          <StatusBadge
            badge={{
              key: 'installCheck',
              view: 'positive',
              text: installBadgeText({ at: check.at, byName: check.by }),
            }}
          />
        )}
      </div>
      {check.reason && (
        <BodyS role="note" className="muted install-check-reason">
          {check.reason}
        </BodyS>
      )}
    </Card>
  );
}
