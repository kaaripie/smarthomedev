import React from 'react';
import { Tabs, TabItem } from '@salutejs/sdds-serv';

export function RegistryTabs({ items, value, onChange, disabled }) {
  const index = items.findIndex((item) => item.value === value);
  function select(nextIndex) {
    const next = items[nextIndex];
    if (!disabled && next && next.value !== value) onChange(next.value);
  }
  return (
    <Tabs
      aria-label="Разделы квартир"
      view="divider"
      size="s"
      index={index}
      disabled={disabled}
      style={{ width: '100%', marginBottom: 16 }}
    >
      {items.map((item, itemIndex) => (
        <TabItem
          key={item.value}
          id={`registry-tab-${item.value}`}
          type="button"
          view="divider"
          size="s"
          itemIndex={itemIndex}
          selected={item.value === value}
          aria-selected={item.value === value}
          aria-controls="registry-panel"
          aria-label={`${item.label} (${item.count})`}
          value={String(item.count)}
          disabled={disabled}
          onIndexChange={select}
          onClick={() => select(itemIndex)}
        >
          {item.label}
        </TabItem>
      ))}
    </Tabs>
  );
}
