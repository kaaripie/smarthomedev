import React from 'react';
import { Select } from '@salutejs/sdds-serv';

/**
 * Обёртка SDDS Select: значение-строка, disabled-пункты, подпись снаружи.
 * Группы (optgroup прототипа) передаются как неактивные пункты-заголовки (group: true).
 */
export function Pick({ id, label, value, items, onChange, disabled = false, placeholder }) {
  return (
    <div className="te-field" data-field={id}>
      <Select
        id={id}
        label={label}
        labelPlacement="outer"
        items={items.map((item) =>
          item.group
            ? { value: '__group:' + item.label, label: item.label, disabled: true }
            : { value: item.value, label: item.label, disabled: Boolean(item.disabled) },
        )}
        value={value || undefined}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(...args) => {
          const v = args.find((x) => typeof x === 'string');
          if (v !== undefined && !v.startsWith('__group:')) onChange(v);
        }}
      />
    </div>
  );
}
