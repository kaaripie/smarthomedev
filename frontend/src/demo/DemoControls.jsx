import { DemoTechnicianSession } from './DemoTechnicianSession.jsx';
import React from 'react';
import { BodyS, Button, Select } from '@salutejs/sdds-serv';
import { roles } from '../domain.mjs';

export function DemoAccountBar({ accounts, actorId, disabled, onChange }) {
  const seen = new Set();
  const options = accounts.map((account) => {
    const label = seen.has(account.role) ? account.label : roles[account.role];
    seen.add(account.role);
    return { value: account.actorId, label };
  });
  return (
    <>
      <div className="role">
        <Select
          aria-label="Демонстрационный аккаунт"
          size="s"
          items={options}
          value={actorId}
          disabled={disabled}
          onChange={(...args) => {
            const next = args.find((item) => typeof item === 'string');
            if (options.some((item) => item.value === next)) onChange(next);
          }}
        />
      </div>
      <DemoTechnicianSession {...{ accounts, actorId, disabled, onChange }} />
    </>
  );
}

export function DemoResetMenu({ disabled, onReset }) {
  return (
    <details className="demo-menu">
      <summary>Деморежим</summary>
      <div className="demo-popover">
        <BodyS>
          Синтетические данные сохраняются только в этом браузере. Сервера и авторизации нет.
        </BodyS>
        <Button
          view="secondary"
          text="Сбросить демоданные"
          disabled={disabled}
          onClick={() => {
            if (!disabled && window.confirm('Сбросить изменения демонстрационных данных?')) {
              onReset();
            }
          }}
        />
      </div>
    </details>
  );
}
