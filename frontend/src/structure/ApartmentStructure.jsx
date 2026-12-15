import React, { useId } from 'react';
import { Accordion, AccordionItem, Badge, BodyS, BodyXS, Button, H4 } from '@salutejs/sdds-serv';
import SettingsOutline from '@salutejs/sdds-icons/16/SettingsOutline';
import { entryStatusLabels } from './structure-model.ts';
import './apartment-structure.css';

/**
 * «Структура квартиры» – общий вид редактора шаблона и карточки наладки.
 * Данные готовит structure-model.ts; режимы отличаются только тем, что передано:
 * toolbar и roomAction (шестерёнка комнаты) есть только в редакторе, статусы строк – у наладчика.
 *
 * selection: 'current' – выбор отмечается aria-current (редактор), 'pressed' – aria-pressed (наладчик).
 */
export function ApartmentStructure({
  label,
  headingLevel = 2,
  rooms,
  footer,
  toolbar = null,
  roomAction = null,
  selection = 'current',
  disabled = false,
  className = '',
  onSelect,
}) {
  const shared = { selection, disabled, onSelect };
  return (
    <aside className={('structure-tree ' + className).trim()} aria-label={label}>
      <H4 role="heading" aria-level={headingLevel}>
        Структура квартиры
      </H4>
      {toolbar ? <div className="structure-actions">{toolbar}</div> : null}
      {rooms.map((room) => (
        <Room key={room.key} room={room} roomAction={roomAction} {...shared} />
      ))}
      <BodyXS className="structure-muted structure-footer">
        {footer.map((line, i) => (
          <span key={i}>{line}</span>
        ))}
      </BodyXS>
    </aside>
  );
}

function Room({ room, roomAction, ...shared }) {
  const id = useId();
  const empty = !room.items.length && !room.groups.length;
  return (
    <Accordion size="s" className="structure-room" defaultActiveEventKey={[id]}>
      <AccordionItem
        eventKey={id}
        alignWithTitle={false}
        titleProps={{ className: 'structure-room-title' }}
        title={
          <span className="structure-room-heading">
            <span className="structure-room-name">{room.name + ' · ' + room.count}</span>
            {roomAction && room.roomId ? (
              <Button
                type="button"
                size="xxs"
                view="clear"
                className="structure-room-settings"
                contentLeft={<SettingsOutline aria-hidden="true" />}
                aria-label={roomAction.label + ' «' + room.name + '»'}
                title={roomAction.label}
                onKeyDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  roomAction.onOpen(room.roomId);
                }}
              />
            ) : null}
          </span>
        }
      >
        {empty ? (
          <BodyXS className="structure-muted structure-empty">Нет устройств</BodyXS>
        ) : (
          <ul className="structure-list">
            {room.items.map((entry) => (
              <StructureRow key={entry.key} entry={entry} {...shared} />
            ))}
            {room.groups.map((group) => (
              <Group key={group.key} group={group} {...shared} />
            ))}
          </ul>
        )}
      </AccordionItem>
    </Accordion>
  );
}

function Group({ group, ...shared }) {
  const text = (
    <span className="structure-text">
      <BodyS as="span" className="structure-group-name">
        {group.name}
      </BodyS>
      <BodyXS as="span" className="structure-muted">
        {group.caption}
      </BodyXS>
    </span>
  );
  return (
    <li className="structure-group" data-group={group.key}>
      <div role="group" aria-label={'Группа «' + group.name + '»'}>
        {group.selectable ? (
          <Button
            type="button"
            size="s"
            stretching="filled"
            view={group.selected ? 'secondary' : 'clear'}
            className="structure-item structure-group-head"
            aria-current={group.selected ? 'true' : undefined}
            aria-label={'Группа «' + group.name + '»'}
            onClick={() => shared.onSelect(group.key)}
          >
            {text}
          </Button>
        ) : (
          <div className="structure-item structure-group-head">{text}</div>
        )}
        <ul
          className="structure-list structure-group-members"
          aria-label={'Устройства группы «' + group.name + '»'}
        >
          {group.items.map((entry) => (
            <StructureRow key={entry.key} entry={entry} {...shared} />
          ))}
        </ul>
      </div>
    </li>
  );
}

/** Маркер статуса устройства наладчика: серый кружок, зелёная рамка или зелёная заливка. */
export function StatusMarker({ status }) {
  return (
    <span
      role="img"
      className={'structure-status structure-status-' + status}
      data-status={status}
      aria-label={'Статус: ' + entryStatusLabels[status]}
    />
  );
}

/** Строка устройства: ярлык кода, название и пояснения, точка статуса (если есть). */
export function StructureRow({ entry, selection = 'current', disabled = false, onSelect }) {
  const selected = entry.selected;
  return (
    <li>
      <Button
        type="button"
        size="s"
        stretching="filled"
        view={selected ? 'secondary' : 'clear'}
        className="structure-item"
        aria-label={entry.ariaLabel}
        aria-current={selection === 'current' && selected ? 'true' : undefined}
        aria-pressed={selection === 'pressed' ? selected : undefined}
        aria-disabled={disabled || undefined}
        tabIndex={disabled ? -1 : undefined}
        onClick={() => {
          if (!disabled) onSelect(entry.key);
        }}
      >
        <span className="structure-line">
          {/* Ярлык кода: transparent, без чёрной заливки; головное устройство — акцентный. */}
          <Badge
            size="s"
            appearance="transparent"
            view={entry.head ? 'accent' : 'default'}
            text={entry.code}
            className="structure-code"
          />
          <span className="structure-text">
            <BodyS as="span">{entry.title}</BodyS>
            {entry.lines.map((line, i) => (
              <BodyXS as="span" key={i} className="structure-muted">
                {line}
              </BodyXS>
            ))}
          </span>
          {entry.status ? <StatusMarker status={entry.status} /> : null}
        </span>
      </Button>
    </li>
  );
}
