import React, { useEffect, useState } from 'react';
import { Button, Steps } from '@salutejs/sdds-serv';
import { assemblyStages } from './assembly-route.ts';
import { ApartmentStructure } from './structure/ApartmentStructure.jsx';
import {
  installerCounters,
  installerKey,
  installerStructure,
} from './structure/structure-model.ts';

export function StagePicker({
  index,
  openKey,
  confirmed,
  notes,
  busy,
  onSelect,
  stages: list = assemblyStages,
}) {
  const [vertical, setVertical] = useState(() => window.matchMedia('(max-width:620px)').matches);
  useEffect(() => {
    const q = window.matchMedia('(max-width:620px)');
    const update = () => setVertical(q.matches);
    q.addEventListener('change', update);
    return () => q.removeEventListener('change', update);
  }, []);
  const items = list.map((stage, i) => ({
    title: (
      <Button
        size="s"
        view="clear"
        type="button"
        role="tab"
        id={'stage-' + stage.key}
        aria-label={stage.title}
        aria-describedby={'stage-status-' + stage.key}
        aria-controls="assembly-content"
        aria-selected={i === index}
        disabled={busy}
        tabIndex={i === index ? 0 : -1}
        onKeyDown={(e) => {
          const end = list.length - 1;
          const next = {
            ArrowDown: (i + 1) % (end + 1),
            ArrowRight: (i + 1) % (end + 1),
            ArrowUp: (i + end) % (end + 1),
            ArrowLeft: (i + end) % (end + 1),
            Home: 0,
            End: end,
          }[e.key];
          if (next !== undefined) {
            e.preventDefault();
            onSelect(next);
            document.getElementById('stage-' + list[next].key)?.focus();
          }
        }}
      >
        <span className="installer-tab-caption">
          <span>{stage.title}</span>
          <small id={'stage-status-' + stage.key}>
            {notes?.[stage.key]
              ? notes[stage.key]
              : confirmed[i]
                ? 'Подтверждено'
                : stage.key === openKey
                  ? 'Текущий шаг'
                  : 'Не подтверждено'}
          </small>
        </span>
      </Button>
    ),
    indicator: i + 1,
    disabled: busy,
    status: i === index ? 'active' : confirmed[i] ? 'completed' : 'inactive',
  }));
  return (
    <div className="installer-steps">
      <Steps
        role="tablist"
        aria-label="Этапы наладки"
        aria-orientation={vertical ? 'vertical' : 'horizontal'}
        orientation={vertical ? 'vertical' : 'horizontal'}
        view="accent"
        size="s"
        items={items}
        onChange={(_, i) => onSelect(i)}
      />
    </div>
  );
}

export function PositionTree({ groups, positions, chosen, channel, counters, busy, onChoose }) {
  const rooms = installerStructure(groups, positions, {
    code: chosen?.code ?? null,
    channel: channel ?? null,
  });
  const byKey = new Map(
    Array.from(groups.values())
      .flat()
      .map((n) => [installerKey(n), n]),
  );
  return (
    <ApartmentStructure
      label="Комнаты и устройства"
      headingLevel={3}
      className="installer-tree"
      rooms={rooms}
      footer={installerCounters(counters)}
      selection="pressed"
      disabled={busy}
      onSelect={(key) => {
        const node = byKey.get(key);
        if (!node || busy) return;
        const p = positions.find((item) => item.code === node.code) || {};
        onChoose(node, p.head);
      }}
    />
  );
}
