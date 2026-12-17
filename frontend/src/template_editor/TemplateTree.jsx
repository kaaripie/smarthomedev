import React from 'react';
import { Button } from '@salutejs/sdds-serv';
import { ApartmentStructure } from '../structure/ApartmentStructure.jsx';
import { editorCounters, editorStructure } from '../structure/structure-model.ts';

/** Структура квартиры редактора шаблона: все комнаты, «＋ Комната / Устройство / Группа», настройки комнат (в режиме «Только чтение» действий нет). */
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
  return (
    <ApartmentStructure
      label="Структура квартиры"
      className="te-tree"
      rooms={editorStructure(cat, draft, selected)}
      footer={editorCounters(cat, draft)}
      selection="current"
      roomAction={readOnly ? null : { label: 'Настроить комнату', onOpen: onRoom }}
      toolbar={
        readOnly ? null : (
          <>
            <Button size="xs" view="secondary" text="＋ Комната" onClick={onAddRoom} />
            <Button size="xs" view="secondary" text="＋ Устройство" onClick={onAddDevice} />
            <Button size="xs" view="secondary" text="＋ Группа" onClick={onAddGroup} />
          </>
        )
      }
      onSelect={onSelect}
    />
  );
}
