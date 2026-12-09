import React from 'react';
import { Select } from '@salutejs/sdds-serv';
export function DemoTechnicianSession({ accounts, actorId, disabled, onChange }) {
  const workers = accounts.filter((a) => a.role === 'tech');
  if (!workers.some((a) => a.actorId === actorId)) return null;
  return (
    <div className="cab-tech-picker">
      <Select
        aria-label="Демоаккаунт наладчика"
        size="s"
        disabled={disabled}
        value={actorId}
        items={workers.map((a) => ({ value: a.actorId, label: a.label.split(' · ')[0] }))}
        onChange={(...args) => {
          const next = args.find((v) => typeof v === 'string');
          if (workers.some((a) => a.actorId === next)) onChange(next);
        }}
      />
    </div>
  );
}
