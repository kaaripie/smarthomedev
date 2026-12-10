import React, { useEffect, useState } from 'react';
import { DatePicker } from '@salutejs/sdds-serv';
import { isShipmentDate } from '../shipments_service/shipment-rules.mjs';

export function WorkDatePicker({ label, value, onChange }) {
  const [draft, setDraft] = useState(null);
  useEffect(() => setDraft(null), [value]);
  return (
    <DatePicker
      size="s"
      label={label}
      aria-label={label}
      labelPlacement="outer"
      format="DD.MM.YYYY"
      lang="ru"
      placeholder="ДД.ММ.ГГГГ"
      preserveInvalidOnBlur
      value={draft ?? value.split('-').reverse().join('.')}
      valueError={Boolean(draft && !isShipmentDate(draft.split('.').reverse().join('-')))}
      onChangeValue={(event, formatted = '') => {
        const raw = event?.type === 'change' ? event.target.value : formatted;
        const iso = raw.split('.').reverse().join('-');
        setDraft(raw);
        if ((!raw || isShipmentDate(iso)) && value !== iso) onChange(iso);
      }}
    />
  );
}
