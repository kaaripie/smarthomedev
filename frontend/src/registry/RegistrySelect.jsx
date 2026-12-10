import React from 'react';
import { Select } from '@salutejs/sdds-serv';
import { pickedOption } from '../registry-view.mjs';
export function RegistrySelect({
  label,
  value,
  options,
  onChange,
  compact = false,
  placeholder,
  disabled = false,
}) {
  return (
    <div>
      <Select
        disabled={disabled}
        label={compact ? undefined : label}
        aria-label={label}
        placeholder={placeholder ?? (compact ? label : undefined)}
        size={compact ? 's' : undefined}
        labelPlacement="outer"
        items={options}
        value={value}
        mode="radio"
        onChange={(...args) => {
          const v = pickedOption(args, options);
          if (v !== undefined) onChange(v);
        }}
      />
    </div>
  );
}
