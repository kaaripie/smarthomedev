import { DemoTechnicianSession } from './DemoTechnicianSession.jsx';
import React from 'react';
import { BodyS, Button, Dropdown, Select } from '@salutejs/sdds-serv';
import { roles } from '../domain.mjs';

export function DemoAccountBar({ accounts, actorId, disabled, onChange }) {
  if (accounts.some((a) => a.actorId === actorId) && accounts.every((a) => a.role === 'tech')) {
    return <DemoTechnicianSession {...{ accounts, actorId, disabled, onChange }} />;
  }
  const options = accounts.map((account) => ({
    value: account.actorId,
    label: accounts.some((a) => a.role === account.role && a.actorId !== account.actorId)
      ? account.label
      : roles[account.role] || account.label,
  }));
  return (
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
  );
}

export function DemoResetMenu({ disabled, onReset }) {
  return (
    <div className="demo-menu">
      <Dropdown
        size="s"
        trigger="click"
        placement="bottom-end"
        listWidth="min(320px, 85vw)"
        items={[{ value: 'reset', label: 'Сбросить демоданные', disabled }]}
        beforeList={
          <div className="cab-menu-description">
            <BodyS>
              Синтетические данные сохраняются только в этом браузере. Сервера и авторизации нет.
            </BodyS>
          </div>
        }
        onItemSelect={() => {
          if (!disabled && window.confirm('Сбросить изменения демонстрационных данных?')) {
            onReset();
          }
        }}
      >
        <Button size="s" view="white" aria-label="Деморежим" text="Деморежим" />
      </Dropdown>
    </div>
  );
}
