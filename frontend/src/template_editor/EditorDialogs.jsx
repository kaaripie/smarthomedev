import React, { useMemo, useState } from 'react';
import { BodyS, BodyXS, Button, H5, TextField } from '@salutejs/sdds-serv';
import { CabinetModal } from '../ui/CabinetModal.jsx';
import { newTypeGroups } from './catalog.ts';
import {
  addDialogState,
  checkDialogModel,
  checkDialogParent,
  initialAddType,
  MESSAGES,
  logicalPositions,
} from './compatibility.ts';
import { Pick } from './Pick.jsx';
import {
  GROUP_NAME_MAX,
  GROUP_TEXT,
  groupDialogState,
  groupRoomItems,
  groupsOf,
} from './groups.ts';
import { ConfirmButton, DangerButton } from '../DangerButton.jsx';

/** Модалка редактора: общая оболочка кабинета (CabinetModal). */
export function EditorModal({ id, title, children, footer, onClose }) {
  return (
    <CabinetModal
      id={id}
      title={title}
      footer={footer}
      onClose={onClose}
      className="te-modal"
      bodyClassName="te-modal-body"
      footerClassName="te-modal-footer"
    >
      {children}
    </CabinetModal>
  );
}

const roomItems = (t) => (t.rooms || []).map((r) => ({ value: r.id, label: r.name }));

function TextInput({ label, value, onChange, maxLength, placeholder }) {
  return (
    <div className="te-field">
      <TextField
        label={label}
        labelPlacement="outer"
        aria-label={label}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

/**
 * «Добавить устройство» (addPosition/commitPosition). Порядок полей — как в прототипе:
 * тип → модель → строка о модели → логические устройства → головное устройство.
 * Код в диалоге не показывается; он резервируется сервером при подтверждении.
 */
export function AddDeviceDialog({ cat, draft, busy, onToast, onSubmit, onClose }) {
  const [type, setType] = useState(() => initialAddType(cat, draft));
  const [parent, setParent] = useState(undefined);
  const [modelId, setModelId] = useState('');
  const [room, setRoom] = useState('r0');
  const [names, setNames] = useState({ model: '', channels: [] });

  const view = useMemo(
    () => addDialogState(cat, draft, { type, parent, model: modelId }),
    [cat, draft, type, parent, modelId],
  );
  // Логические устройства перестраиваются только при реальной смене модели (renderNewChannels).
  // Ключ модели нормализуется к строке: для головы и неизвестного типа view.model может быть
  // undefined, а в состоянии хранится '' – без нормализации сравнение никогда не сходится,
  // и setNames в рендере зацикливает React (#301, «белая страница»).
  const modelKey = view.model || '';
  const channels =
    names.model === modelKey ? names.channels : (view.channels || []).map((c) => ({ ...c }));
  if (names.model !== modelKey) setNames({ model: modelKey, channels });

  const typeItems = newTypeGroups(cat).flatMap((g) => [
    { group: true, label: g.label },
    ...g.options,
  ]);

  const changeType = (next) => {
    if (!cat.positionTypes[next] || next === type) return;
    setType(next);
    setParent(undefined);
    setModelId('');
  };
  const changeParent = (code) => {
    const r = checkDialogParent(cat, draft, { type, model: view.model }, code);
    if (!r.ok) {
      onToast(r.message);
      return;
    }
    setParent(code);
  };
  const changeModel = (id) => {
    const r = checkDialogModel(cat, draft, { type, model: id, parent: view.parent });
    if (!r.ok) {
      onToast(r.message);
      if (r.resetModel) setModelId('');
      return;
    }
    setModelId(id);
  };
  const editChannel = (i, patch) =>
    setNames({
      model: names.model,
      channels: channels.map((c, k) => (k === i ? { ...c, ...patch } : c)),
    });

  const submit = () => {
    if (view.kind === 'head') return onSubmit({ type, room });
    const single = channels.length === 1;
    return onSubmit({
      type,
      model: view.model,
      parent: view.parent,
      name: single ? channels[0].name : undefined,
      room: single ? channels[0].room : undefined,
      channels: single ? undefined : channels.map((c) => ({ name: c.name, room: c.room })),
    });
  };

  return (
    <EditorModal
      id="te-add-device"
      title="Добавить устройство"
      onClose={onClose}
      footer={
        <>
          <Button size="s" view="clear" text="Закрыть" onClick={onClose} />
          <Button
            size="s"
            view="accent"
            text="Добавить устройство"
            disabled={busy || view.primaryDisabled}
            onClick={submit}
          />
        </>
      }
    >
      <Pick
        id="te-new-type"
        label="Тип позиции"
        value={type}
        items={typeItems}
        onChange={changeType}
      />
      {view.kind === 'head' ? (
        <Pick
          id="te-new-room"
          label="Комната"
          value={room}
          items={roomItems(draft)}
          onChange={setRoom}
        />
      ) : (
        <>
          <Pick
            id="te-new-model"
            label="Модель"
            value={view.model}
            placeholder={MESSAGES.chooseModel}
            items={view.models}
            onChange={changeModel}
          />
          {view.modelInfo ? (
            <BodyXS className="te-muted te-model-info">{view.modelInfo}</BodyXS>
          ) : null}
          {view.logicalHint ? (
            <BodyS className="te-muted">{view.logicalHint}</BodyS>
          ) : channels.length === 1 ? (
            <div className="te-grid2">
              <TextInput
                label="Название"
                value={channels[0].name}
                maxLength={120}
                onChange={(name) => editChannel(0, { name })}
              />
              <Pick
                id="te-new-room"
                label="Комната"
                value={channels[0].room}
                items={roomItems(draft)}
                onChange={(r) => editChannel(0, { room: r })}
              />
            </div>
          ) : (
            channels.map((c, i) => (
              <div className="te-channel-card" key={c.index}>
                <H5>{c.title}</H5>
                <div className="te-grid2">
                  <TextInput
                    label="Название"
                    value={c.name}
                    maxLength={120}
                    onChange={(name) => editChannel(i, { name })}
                  />
                  <Pick
                    id={'te-new-room-' + c.index}
                    label="Комната"
                    value={c.room}
                    items={roomItems(draft)}
                    onChange={(r) => editChannel(i, { room: r })}
                  />
                </div>
              </div>
            ))
          )}
          {view.parentField?.kind === 'message' ? (
            <BodyS className="te-muted">{view.parentField.text}</BodyS>
          ) : view.parentField?.kind === 'select' ? (
            <Pick
              id="te-new-parent"
              label="Головное устройство"
              value={view.parentField.value}
              items={view.parentField.options}
              onChange={changeParent}
            />
          ) : null}
        </>
      )}
    </EditorModal>
  );
}

const candidateItems = (list) => list.map((c) => ({ value: c.key, label: c.label }));

/**
 * «Добавить группу»: название и комната, затем первое устройство (задаёт тип), затем поле
 * для следующего устройства – пока есть свободные устройства этого типа. В конце «Сохранить».
 */
export function AddGroupDialog({ cat, draft, onSubmit, onClose }) {
  const [name, setName] = useState('');
  const [room, setRoom] = useState('');
  const [members, setMembers] = useState([]);
  const view = useMemo(
    () => groupDialogState(cat, draft, { name, room, members }),
    [cat, draft, name, room, members],
  );
  const choose = (i, key) => {
    if (i === 0) {
      // Первое устройство задаёт тип: при смене типа остальные выборы сбрасываются.
      const next = groupDialogState(cat, draft, { members: [key] });
      const keep = members.slice(1).filter((m) => next.next.some((c) => c.key === m));
      setMembers([key, ...keep]);
    } else setMembers([...members.slice(0, i), key, ...members.slice(i + 1)]);
  };
  // Пункты поля i: свободные каналы типа, не выбранные в других полях, и текущий выбор.
  const itemsFor = (i) => {
    if (i === 0) return candidateItems(view.first);
    const pool = groupDialogState(cat, draft, { members: [members[0]] }).next;
    return candidateItems(pool.filter((c) => c.key === members[i] || !members.includes(c.key)));
  };
  const fields = view.showNext ? [...members, ''] : members.length ? members : [''];
  return (
    <EditorModal
      id="te-add-group"
      title="Добавить группу"
      onClose={onClose}
      footer={
        <>
          <Button size="s" view="clear" text="Закрыть" onClick={onClose} />
          <Button
            size="s"
            view="accent"
            text="Сохранить"
            disabled={!view.canSave}
            onClick={() => onSubmit({ name, room, members })}
          />
        </>
      }
    >
      <div className="te-grid2">
        <TextInput
          label="Название группы"
          value={name}
          maxLength={GROUP_NAME_MAX}
          placeholder="Например, Весь свет"
          onChange={setName}
        />
        <Pick
          id="te-group-room"
          label="Комната группы"
          value={room}
          placeholder="Выберите комнату"
          items={groupRoomItems(draft)}
          onChange={setRoom}
        />
      </div>
      {view.first.length ? (
        <>
          {fields.map((key, i) => (
            <Pick
              key={i}
              id={'te-group-member-' + (i + 1)}
              label={'Устройство ' + (i + 1)}
              value={key}
              placeholder={
                i ? 'Добавьте устройство типа «' + view.typeName + '»' : 'Выберите устройство'
              }
              items={itemsFor(i)}
              onChange={(next) => choose(i, next)}
            />
          ))}
          <BodyXS className="te-muted">
            {view.type
              ? 'Тип группы: ' +
                view.typeName +
                '. После сохранения устройства перейдут в комнату группы.'
              : 'Первое устройство задаёт тип группы. В группу входят только исполнительные устройства одного типа.'}
          </BodyXS>
        </>
      ) : (
        <BodyS className="te-muted">{GROUP_TEXT.noCandidates}</BodyS>
      )}
    </EditorModal>
  );
}

/** «Добавить комнату» (addRoom/commitRoom). */
export function AddRoomDialog({ onSubmit, onClose }) {
  const [name, setName] = useState('');
  return (
    <EditorModal
      id="te-add-room"
      title="Добавить комнату"
      onClose={onClose}
      footer={
        <>
          <Button size="s" view="clear" text="Закрыть" onClick={onClose} />
          <Button size="s" view="accent" text="Добавить" onClick={() => onSubmit(name)} />
        </>
      }
    >
      <TextInput
        label="Название комнаты"
        value={name}
        maxLength={80}
        placeholder="Например, Спальня"
        onChange={setName}
      />
      <BodyS className="te-muted">
        «Без комнаты» существует всегда. Все позиции можно перемещать между комнатами.
      </BodyS>
    </EditorModal>
  );
}

/** Комната: «Без комнаты» — только просмотр; прочие — переименование и удаление. */
export function RoomDialog({ cat, draft, roomId, readOnly, onRename, onRemove, onClose }) {
  const room = (draft.rooms || []).find((r) => r.id === roomId);
  const [name, setName] = useState(room?.name || '');
  const [confirmRemove, setConfirmRemove] = useState(false);
  if (!room) return null;
  const physical = (draft.positions || []).filter((p) => p.room === roomId).length;
  if (readOnly) {
    return (
      <EditorModal
        id="te-room"
        title={room.name}
        onClose={onClose}
        footer={<Button size="s" view="clear" text="Закрыть" onClick={onClose} />}
      >
        <BodyS>
          {roomId === 'r0'
            ? 'Системная группа устройств без назначенной комнаты.'
            : 'Комната в открытой версии шаблона.'}
        </BodyS>
        <BodyS>
          Логических устройств:{' '}
          {logicalPositions(cat, draft).filter((ep) => ep.room === roomId).length}
        </BodyS>
      </EditorModal>
    );
  }
  if (roomId === 'r0')
    return (
      <EditorModal
        id="te-room"
        title="Без комнаты"
        onClose={onClose}
        footer={<Button size="s" view="clear" text="Закрыть" onClick={onClose} />}
      >
        <BodyS>
          Системная группа для устройств без назначенной комнаты. Её нельзя переименовать или
          удалить.
        </BodyS>
      </EditorModal>
    );
  if (confirmRemove)
    return (
      <EditorModal
        id="te-room-remove"
        title={'Удалить комнату «' + room.name + '»'}
        onClose={onClose}
        footer={
          <>
            <Button size="s" view="clear" text="Закрыть" onClick={onClose} />
            <DangerButton size="s" text="Удалить комнату" onClick={() => onRemove(roomId)} />
          </>
        }
      >
        <BodyS>
          Устройства ({physical}) не удаляются: они перейдут в «Без комнаты». Коды, родительские
          головы, настройки и сценарии сохранятся.
        </BodyS>
        {groupsOf(draft).some((g) => g.room === roomId) ? (
          <BodyS>
            {'Группы комнаты будут расформированы: ' +
              groupsOf(draft)
                .filter((g) => g.room === roomId)
                .map((g) => '«' + g.name + '»')
                .join(', ') +
              '.'}
          </BodyS>
        ) : null}
      </EditorModal>
    );
  return (
    <EditorModal
      id="te-room"
      title={'Комната «' + room.name + '»'}
      onClose={onClose}
      footer={
        <>
          <DangerButton size="s" text="Удалить комнату" onClick={() => setConfirmRemove(true)} />
          <Button size="s" view="clear" text="Закрыть" onClick={onClose} />
          <Button size="s" view="accent" text="Сохранить" onClick={() => onRename(roomId, name)} />
        </>
      }
    >
      <TextInput label="Название" value={name} maxLength={80} onChange={setName} />
      <BodyS className="te-muted">
        Устройств: {physical}. При удалении комнаты они перейдут в «Без комнаты», коды и назначения
        сохранятся.
      </BodyS>
    </EditorModal>
  );
}

/** Замена нативного confirm() прототипа: тот же текст, кнопки «Отмена» / «ОК» (danger – опасное «ОК»). */
export function ConfirmDialog({ id, text, danger = false, onConfirm, onClose }) {
  return (
    <EditorModal
      id={id}
      title="Подтвердите действие"
      onClose={onClose}
      footer={
        <>
          <Button size="s" view="clear" text="Отмена" onClick={onClose} />
          <ConfirmButton size="s" danger={danger} text="ОК" onClick={onConfirm} />
        </>
      }
    >
      <BodyS>{text}</BodyS>
    </EditorModal>
  );
}
