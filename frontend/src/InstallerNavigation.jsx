import React, { useEffect, useState } from 'react';
import {
  Accordion,
  AccordionItem,
  Button,
  Card,
  Cell,
  Chip,
  Indicator,
  Steps,
} from '@salutejs/sdds-serv';
import { assemblyStages } from './assembly-route.mjs';
import { channelShort, deviceModel } from './api/device-models.mjs';

export function StagePicker({ index, openKey, confirmed, busy, packingBlocked, onSelect }) {
  const [vertical, setVertical] = useState(() => window.matchMedia('(max-width:620px)').matches);
  useEffect(() => {
    const q = window.matchMedia('(max-width:620px)');
    const update = () => setVertical(q.matches);
    q.addEventListener('change', update);
    return () => q.removeEventListener('change', update);
  }, []);
  const items = assemblyStages.map((stage, i) => ({
    title: (
      <Button
        size="s"
        view="clear"
        type="button"
        role="tab"
        id={'stage-' + stage.key}
        aria-label={stage.title}
        aria-controls="assembly-content"
        aria-selected={i === index}
        disabled={busy || (packingBlocked && stage.key === 'packing')}
        tabIndex={
          i === index ||
          (packingBlocked && assemblyStages[index]?.key === 'packing' && stage.key === 'tests')
            ? 0
            : -1
        }
        onKeyDown={(e) => {
          const end = assemblyStages.length - (packingBlocked ? 2 : 1);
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
            document.getElementById('stage-' + assemblyStages[next].key)?.focus();
          }
        }}
      >
        {stage.title}
      </Button>
    ),
    indicator: i + 1,
    disabled: busy,
    content: confirmed[i]
      ? 'Подтверждено'
      : stage.key === openKey
        ? 'Текущий шаг'
        : 'Не подтверждено',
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
        hasContent="all"
        items={items}
        onChange={(_, i) => onSelect(i)}
      />
    </div>
  );
}

export function PositionTree({
  groups,
  rooms,
  positions,
  chosen,
  channel,
  counters,
  apartment,
  busy,
  onChoose,
}) {
  const sections = Array.from(groups).filter(([, nodes]) => nodes.length);
  return (
    <aside aria-label="Комнаты и устройства">
      <Card orientation="vertical" className="installer-card installer-tree">
        <h3>Структура квартиры</h3>
        <small>
          Физических приборов: {counters.physicalBound} из {counters.physicalTotal} назначено
        </small>
        <small>
          Логических устройств: {counters.logicalDone} из {counters.logicalTotal} проверено
        </small>
        <Accordion size="s" stretching="filled" defaultActiveEventKey={sections.map((_, i) => i)}>
          {sections.map(([id, nodes], i) => (
            <AccordionItem
              key={id ?? 'other'}
              eventKey={i}
              title={rooms.find((r) => r?.id === id)?.name || 'Без комнаты'}
              defaultIconPlacement="left"
            >
              {nodes.map((node) => {
                const p = positions.find((item) => item.code === node.code) || {};
                const head = p.type?.startsWith('head-');
                const sn =
                  node.sn ||
                  apartment.headBindings?.[p.code]?.sn ||
                  apartment.deviceBindings?.[p.code]?.sn;
                const title = node.name || p.name || p.model;
                const type = head
                  ? 'Головное устройство'
                  : node.channel && deviceModel(p.model).channels > 1
                    ? channelShort(p, node.channel)
                    : deviceModel(p.model).typeName || node.label;
                const detail = sn
                  ? 'S/N: ' + sn
                  : node.bound
                    ? 'Подключено'
                    : 'Экземпляр не назначен';
                const choose = () => {
                  if (!busy) onChoose(node, head);
                };
                return (
                  <Cell
                    key={node.key}
                    role="button"
                    aria-label={
                      node.code +
                      ' · ' +
                      title +
                      ' ' +
                      type +
                      ' ' +
                      detail +
                      ' · ' +
                      (node.done ? 'Проверено' : node.bound ? 'Назначено' : 'Не назначено')
                    }
                    className="installer-node"
                    size="xs"
                    stretching="filled"
                    tabIndex={busy ? -1 : 0}
                    aria-disabled={busy}
                    aria-pressed={
                      node.code === chosen?.code && (node.channel ?? null) === (channel ?? null)
                    }
                    onClick={choose}
                    onKeyDown={(e) => {
                      if (e.key === ' ' || e.key === 'Enter') {
                        e.preventDefault();
                        choose();
                      }
                    }}
                    contentLeft={
                      <Chip
                        as="span"
                        readOnly
                        hasClear={false}
                        size="xxs"
                        view="secondary"
                        text={node.code}
                      />
                    }
                    contentRight={
                      <Indicator
                        size="s"
                        view={node.done ? 'positive' : node.bound ? 'accent' : 'inactive'}
                        aria-hidden="true"
                      />
                    }
                  >
                    <div className="installer-node-text">
                      <strong>{title}</strong>
                      <small>{type + (p.parent ? ' · ' + p.parent : '')}</small>
                      <small>{detail}</small>
                    </div>
                  </Cell>
                );
              })}
            </AccordionItem>
          ))}
        </Accordion>
      </Card>
    </aside>
  );
}
