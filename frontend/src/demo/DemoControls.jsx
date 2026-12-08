import React, { useState } from 'react';
import { BodyS, Button, Select } from '@salutejs/sdds-serv';

export function useDemoRole() {
  return useState('engineer');
}

export function DemoRolePicker({ value, roles, disabled, onChange }) {
  return (
    <div className="role">
      <Select
        label="Роль"
        labelPlacement="outer"
        items={Object.entries(roles).map(([id, label]) => ({ value: id, label }))}
        value={value}
        disabled={disabled}
        onChange={(...args) => {
          const next = args.find((item) => typeof item === 'string');
          if (next !== undefined && Object.hasOwn(roles, next)) onChange(next);
        }}
      />
    </div>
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
