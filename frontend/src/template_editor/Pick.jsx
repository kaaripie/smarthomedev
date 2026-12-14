import React from 'react';
import { Select } from '@salutejs/sdds-serv';
import { SELECT_LIST_PROPS, selectedValue, keepDialogOnListEscape } from '../ui/select-list.ts';

/**
 * Обёртка SDDS Select: значение-строка, disabled-пункты, подпись снаружи.
 * Группы (optgroup прототипа) передаются как неактивные пункты-заголовки (group: true).
 * Повторный выбор того же пункта не меняет значение (mode="radio"), а onChange получает
 * только пункт из списка: пустая строка «снятия выбора» сюда не доходит.
 */
export function Pick({ id, label, value, items = [], onChange, disabled = false, placeholder }) {
  const options = items.map((item) =>
    item.group
      ? { value: '__group:' + item.label, label: item.label, disabled: true }
      : { value: item.value, label: item.label, disabled: Boolean(item.disabled) },
  );
  return (
    <div className="te-field" data-field={id} onKeyDown={keepDialogOnListEscape}>
      <Select
        {...SELECT_LIST_PROPS}
        id={id}
        label={label}
        labelPlacement="outer"
        items={options}
        value={value || undefined}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(...args) => {
          const v = selectedValue(args, options);
          if (v !== undefined && v !== value) onChange(v);
        }}
      />
    </div>
  );
}
