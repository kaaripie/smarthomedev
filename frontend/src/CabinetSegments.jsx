import React from 'react';
import { SegmentGroup, SegmentItem, SegmentProvider } from '@salutejs/sdds-serv';
import DoneOutline from '@salutejs/sdds-icons/16/DoneOutline';

export function CabinetSegments({ label, items, value, onChange }) {
  return (
    <SegmentProvider
      selected={value == null ? [] : [String(value)]}
      singleSelectedRequired
      onChangeSelected={(id) => {
        const next = items.find((item) => String(item.value) === id);
        if (next) onChange(next.value);
      }}
    >
      <SegmentGroup size="s" view="clear" selectionMode="single" role="group" aria-label={label}>
        {items.map((item) => (
          <SegmentItem
            key={item.value}
            type="button"
            size="s"
            view="secondary"
            value={String(item.value)}
            label={item.label}
            aria-pressed={item.value === value}
            contentLeft={item.value === value ? <DoneOutline aria-hidden="true" /> : undefined}
          />
        ))}
      </SegmentGroup>
    </SegmentProvider>
  );
}
