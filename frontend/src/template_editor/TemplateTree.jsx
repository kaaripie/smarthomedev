import React, { useId } from 'react';
import { Accordion, AccordionItem, Badge, BodyS, BodyXS, Button, H4 } from '@salutejs/sdds-serv';
import SettingsOutline from '@salutejs/sdds-icons/16/SettingsOutline';
import { deviceDescriptor, logicalPositions } from './compatibility.ts';
import { isHead } from './catalog.ts';
import { groupDescriptor, roomTree } from './groups.ts';
import { GROUP_SELECTION } from './editor-session.ts';
import './template-tree.css';

function DeviceItem({ cat, ep, selected, onSelect }) {
  return (
    <li>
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
  );
}

/** Группа в структуре: заголовок (открывает настройки группы) и полоса слева от устройств. */
function GroupNode({ cat, node, selected, onSelect }) {
  const key = GROUP_SELECTION + node.group.id;
  return (
    <li className="te-group" data-group={node.group.id}>
      <Button
        type="button"
        size="s"
        stretching="filled"
        view={key === selected ? 'secondary' : 'clear'}
        className="te-device-action te-group-action"
        aria-current={key === selected ? 'true' : undefined}
        aria-label={'Группа «' + node.group.name + '»'}
        onClick={() => onSelect(key)}
      >
        <span className="te-node-text">
          <BodyS as="span" className="te-group-name">
            {node.group.name}
          </BodyS>
          <BodyXS as="span" className="te-muted">
            {'Группа · ' + groupDescriptor(cat, node.group)}
          </BodyXS>
        </span>
      </Button>
      <ul className="te-group-members" aria-label={'Устройства группы «' + node.group.name + '»'}>
        {node.items.map((ep) => (
          <DeviceItem key={ep.key} cat={cat} ep={ep} selected={selected} onSelect={onSelect} />
        ))}
      </ul>
    </li>
  );
}

function Room({ cat, draft, room, selected, readOnly, onSelect, onRoom }) {
  const id = useId();
  const tree = roomTree(cat, draft, room.id);
  const action = readOnly ? 'Сведения о комнате' : 'Настроить комнату';
  return (
    <Accordion size="s" className="te-room" defaultActiveEventKey={[id]}>
      <AccordionItem
        eventKey={id}
        alignWithTitle={false}
        titleProps={{ className: 'te-room-title-slot' }}
        title={
          <span className="te-room-heading">
            <span className="te-room-name">{room.name + ' · ' + tree.count}</span>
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
        {tree.count ? (
          <ul>
            {tree.loose.map((ep) => (
              <DeviceItem key={ep.key} cat={cat} ep={ep} selected={selected} onSelect={onSelect} />
            ))}
            {tree.groups.map((node) => (
              <GroupNode
                key={node.group.id}
                cat={cat}
                node={node}
                selected={selected}
                onSelect={onSelect}
              />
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
  onAddGroup,
}) {
  const logical = logicalPositions(cat, draft);
  return (
    <aside className="te-tree" aria-label="Структура квартиры">
      <H4 role="heading" aria-level={2}>
        Структура квартиры
      </H4>
      {readOnly ? null : (
        <div className="te-actions te-tree-actions">
          <Button size="xs" view="secondary" text="＋ Комната" onClick={onAddRoom} />
          <Button size="xs" view="secondary" text="＋ Устройство" onClick={onAddDevice} />
          <Button size="xs" view="secondary" text="＋ Группа" onClick={onAddGroup} />
        </div>
      )}
      {(draft.rooms || []).map((room) => (
        <Room
          key={room.id}
          cat={cat}
          draft={draft}
          room={room}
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
