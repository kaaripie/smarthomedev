import React from 'react';
import { Select } from '@salutejs/sdds-serv';
import { SELECT_LIST_PROPS, keepDialogOnListEscape } from '../ui/select-list.ts';
import { pickedOption } from '../registry-view.ts';
export function RegistrySelect({
  label,
  value,
  options,
  onChange,
  compact = false,
  showLabel = !compact,
  placeholder,
  disabled = false,
  className,
}) {
  return (
    <div className={className} onKeyDown={keepDialogOnListEscape}>
      <Select
        {...SELECT_LIST_PROPS}
        disabled={disabled}
        label={showLabel ? label : undefined}
        aria-label={label}
        placeholder={placeholder ?? (compact ? label : undefined)}
        size={compact ? 's' : undefined}
        labelPlacement="outer"
        items={options}
        value={value}
        onChange={(...args) => {
          const v = pickedOption(args, options);
          if (v !== undefined) onChange(v);
        }}
      />
    </div>
  );
}
