import React, { useId } from 'react';
import { Accordion, AccordionItem, Badge, BodyS, BodyXS, Button, H4 } from '@salutejs/sdds-serv';
import SettingsOutline from '@salutejs/sdds-icons/16/SettingsOutline';
import { deviceDescriptor, logicalPositions } from './compatibility.mjs';
import { isHead } from './catalog.mjs';
import './template-tree.css';

function Room({ cat, room, items, selected, readOnly, onSelect, onRoom }) {
  const id = useId();
  const action = readOnly ? 'Сведения о комнате' : 'Настроить комнату';
  return (
    <Accordion size="s" className="te-room" defaultActiveEventKey={[id]}>
      <AccordionItem
        eventKey={id}
        alignWithTitle={false}
        titleProps={{ className: 'te-room-title-slot' }}
        title={
          <span className="te-room-heading">
            <span className="te-room-name">{room.name + ' · ' + items.length}</span>
            <Button
              type="button"
              size="xxs"
              view="clear"
              className="te-room-settings"
              contentLeft={<SettingsOutline aria-hidden="true" />}
              aria-label={action + ' «' + room.name + '»'}
              title={action}
              onKeyDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                onRoom(room.id);
              }}
            />
          </span>
        }
      >
        {items.length ? (
          <ul>
            {items.map((ep) => (
              <li key={ep.key}>
                <Button
                  type="button"
                  size="s"
                  stretching="filled"
                  view={ep.key === selected ? 'secondary' : 'clear'}
                  className="te-device-action"
                  aria-current={ep.key === selected ? 'true' : undefined}
                  onClick={() => onSelect(ep.key)}
                >
                  <span className="te-device-line">
                    <Badge size="s" view={isHead(cat, ep) ? 'accent' : 'default'} text={ep.code} />
                    <span className="te-node-text">
                      <BodyS as="span">{ep.name}</BodyS>
                      <BodyXS as="span" className="te-muted">
                        {deviceDescriptor(cat, ep)}
                      </BodyXS>
                    </span>
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <BodyXS className="te-muted te-empty-room">Нет устройств</BodyXS>
        )}
      </AccordionItem>
    </Accordion>
  );
}

export function TemplateTree({
  cat,
  draft,
  selected,
  readOnly,
  onSelect,
  onRoom,
  onAddRoom,
  onAddDevice,
}) {
  const logical = logicalPositions(cat, draft);
  return (
    <aside className="te-tree" aria-label="Структура квартиры">
      <H4 role="heading" aria-level={2}>
        Структура квартиры
      </H4>
      {readOnly ? null : (
        <div className="te-actions">
          <Button size="s" view="secondary" text="＋ Комната" onClick={onAddRoom} />
          <Button size="s" view="secondary" text="＋ Устройство" onClick={onAddDevice} />
        </div>
      )}
      {(draft.rooms || []).map((room) => (
        <Room
          key={room.id}
          cat={cat}
          room={room}
          items={logical.filter((ep) => ep.room === room.id)}
          selected={selected}
          readOnly={readOnly}
          onSelect={onSelect}
          onRoom={onRoom}
        />
      ))}
      <BodyXS className="te-muted te-tree-footer">
        Физических приборов: {(draft.positions || []).length}
        <br />
        Логических устройств: {logical.length}
      </BodyXS>
    </aside>
  );
}
