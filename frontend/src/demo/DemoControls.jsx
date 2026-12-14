import React from 'react';
import { BodyS, Button, Dropdown, Select } from '@salutejs/sdds-serv';
import { SELECT_LIST_PROPS } from '../ui/select-list.ts';
import { roles } from '../domain.ts';

export function DemoAccountBar({ accounts, actorId, disabled, onChange }) {
  const options = accounts.map((account) => ({
    value: account.actorId,
    // Первый вход роли подписан ролью, следующие – полным именем: «Наладчик», «Наладчик 2 · Наладчик».
    label:
      accounts.find((a) => a.role === account.role) === account
        ? roles[account.role] || account.label
        : account.label,
  }));
  return (
    <div className="role">
      <Select
        {...SELECT_LIST_PROPS}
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
