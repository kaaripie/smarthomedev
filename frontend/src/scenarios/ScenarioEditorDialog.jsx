// Диалог «Новый сценарий» / «Редактирование сценария» / «Сценарий · только чтение» на SDDS.
// Перенос showScenarioEditor/openScenarioReadonly эталона v8.12. Вся логика — в editor.ts:
// Компонент держит буфер и открытое меню добавления.
// Сохранение отдаёт новый список сценариев наружу (onCommit), запись черновика — у template_editor.
import React, { useEffect, useRef, useState } from 'react';
import { notifyFailure } from '../notice-channel.ts';
import { BodyS, Button, H5, Select, TextField } from '@salutejs/sdds-serv';
import { SELECT_LIST_PROPS, selectedValue, keepDialogOnListEscape } from '../ui/select-list.ts';
import { EditorModal } from '../template_editor/EditorDialogs.jsx';
import { scenarioEditor as E, scenarioModel as M } from './v8_12.ts';
import { ADD_MENU, EDITOR_TEXT, OPTIONS, WEEKDAYS, rowTypeLabel } from './texts.ts';
import { ModeBadge } from './ModeBadge.jsx';
import './scenarios.css';

const pairs = (list) => list.map(([value, label]) => ({ value, label }));

/**
 * SDDS Select без видимой подписи. Подпись передаётся в label (SDDS связывает её с
 * combobox через aria-labelledby) и скрывается только визуально: aria-label на
 * обёртке не даёт имени самому полю.
 */
function Choice({ id, label, value, items, onChange, disabled, renderItem, renderValue }) {
  return (
    <div className="sc-choice sc-label-hidden" data-choice={id} onKeyDown={keepDialogOnListEscape}>
      <Select
        {...SELECT_LIST_PROPS}
        id={id}
        size="s"
        label={label}
        labelPlacement="outer"
        title={label}
        items={items}
        value={value ?? ''}
        disabled={disabled}
        renderItem={renderItem}
        renderValue={renderValue}
        listWidth="auto"
        onChange={(...args) => {
          const v = selectedValue(args, items);
          if (v !== undefined && v !== value) onChange(v);
        }}
      />
    </div>
  );
}

/** Выбор устройства: имя и серая комната (scDevSelectHTML). */
function DevicePick({ id, label, endpoints, value, onChange, disabled }) {
  const items = endpoints.map((ep) => ({
    value: ep.value,
    label: ep.name + (ep.room ? ' · ' + ep.room : ''),
    name: ep.name,
    room: ep.room,
  }));
  // Как в эталоне: неизвестное значение показывается первым пунктом списка.
  const current = items.find((x) => x.value === value) ? value : items[0]?.value;
  return (
    <Choice
      id={id}
      label={label}
      items={items}
      value={current}
      disabled={disabled}
      onChange={onChange}
      renderItem={(it) => (
        <span className="sc-dev">
          <span className="sc-dev-name">{it.name}</span>
          {it.room ? (
            <>
              <span className="sc-dev-dot">·</span>
              <span className="sc-dev-room">{it.room}</span>
            </>
          ) : null}
        </span>
      )}
    />
  );
}

function Field({
  id,
  label,
  value,
  onChange,
  disabled,
  type = 'text',
  placeholder,
  maxLength,
  ...rest
}) {
  return (
    <div className="sc-input" data-input={id}>
      <TextField
        id={id}
        size="s"
        type={type}
        aria-label={label}
        title={label}
        value={value ?? ''}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        {...rest}
      />
    </div>
  );
}

function ConditionFields({ t, c, i, ro, update }) {
  if (c.kind === 'datetime')
    return (
      <>
        <Field
          id={'scDate' + i}
          label="Дата"
          type="date"
          value={c.date}
          disabled={ro}
          onChange={(date) => update((b) => E.patchLine(b, 'conditions', i, { date }))}
        />
        <Field
          id={'scTime' + i}
          label={EDITOR_TEXT.projectTime}
          type="time"
          value={c.time}
          disabled={ro}
          onChange={(time) => update((b) => E.patchLine(b, 'conditions', i, { time }))}
        />
      </>
    );
  if (c.kind === 'weekly')
    return (
      <>
        <Field
          id={'scTime' + i}
          label={EDITOR_TEXT.projectTime}
          type="time"
          value={c.time}
          disabled={ro}
          onChange={(time) => update((b) => E.patchLine(b, 'conditions', i, { time }))}
        />
        {ro ? (
          // Решение /root: при просмотре расписание показывается как данные, без кнопок.
          <ul className="sc-weekdays sc-weekdays-ro" aria-label="Дни недели">
            {WEEKDAYS.map((d, k) => {
              const on = c.days.includes(k + 1);
              return (
                <li key={d} className={on ? 'sc-day sc-day-on' : 'sc-day'} data-day={k + 1}>
                  {d}
                  <span className="sc-sr-only">{on ? ' — выбран' : ' — не выбран'}</span>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="sc-weekdays" role="group" aria-label="Дни недели">
            {WEEKDAYS.map((d, k) => {
              const on = c.days.includes(k + 1);
              return (
                <Button
                  key={d}
                  size="xs"
                  view={on ? 'secondary' : 'clear'}
                  aria-pressed={on}
                  text={d}
                  onClick={() => update((b) => E.toggleDay(b, i, k + 1))}
                />
              );
            })}
          </div>
        )}
      </>
    );
  if (c.kind === 'phrase')
    return (
      <Field
        id={'scPhrase' + i}
        label="Фраза условия"
        value={c.text}
        maxLength={300}
        placeholder={EDITOR_TEXT.phrasePlaceholder}
        disabled={ro}
        onChange={(text) => update((b) => E.patchLine(b, 'conditions', i, { text }))}
      />
    );
  const vo = E.conditionValueOptions(t, c);
  return (
    <>
      <DevicePick
        id={'scCondDevice' + i}
        label="Устройство условия"
        endpoints={E.conditionDeviceOptions(t)}
        value={M.endpointValue(t, c.device, c.channel)}
        disabled={ro}
        onChange={(v) => update((b) => E.conditionDevice(b, t, i, v))}
      />
      {vo.operators ? (
        <>
          <Choice
            id={'scCondOp' + i}
            label="Сравнение температуры"
            items={pairs(vo.operators)}
            value={c.operator}
            disabled={ro}
            onChange={(operator) => update((b) => E.patchLine(b, 'conditions', i, { operator }))}
          />
          <Field
            id={'scCondValue' + i}
            label="Температура"
            type="number"
            value={c.value}
            disabled={ro}
            onChange={(value) => update((b) => E.patchLine(b, 'conditions', i, { value }))}
          />
        </>
      ) : (
        <Choice
          id={'scCondValue' + i}
          label="Событие"
          items={pairs(vo.values)}
          value={c.value}
          disabled={ro}
          onChange={(value) => update((b) => E.patchLine(b, 'conditions', i, { value }))}
        />
      )}
    </>
  );
}

function ActionFields({ t, buffer, x, i, ro, update }) {
  const patch = (p) => update((b) => E.patchLine(b, 'actions', i, p));
  if (x.kind === 'speaker')
    return (
      <>
        <Choice
          id={'scSpeakerMode' + i}
          label="Действие колонки"
          items={pairs(OPTIONS.speakerMode)}
          value={x.mode}
          disabled={ro}
          onChange={(v) => update((b) => E.speakerMode(b, t, i, v))}
        />
        <DevicePick
          id={'scSpeakerTarget' + i}
          label="Колонка"
          endpoints={E.speakerTargetOptions(t, x.mode)}
          value={x.target}
          disabled={ro}
          onChange={(target) => patch({ target })}
        />
        <Field
          id={'scMessage' + i}
          label="Текст для колонки"
          value={x.text}
          maxLength={1000}
          placeholder={
            x.mode === 'say' ? EDITOR_TEXT.sayPlaceholder : EDITOR_TEXT.commandPlaceholder
          }
          disabled={ro}
          onChange={(text) => patch({ text })}
        />
      </>
    );
  if (['scenario_status', 'run_scenario'].includes(x.kind))
    return (
      <>
        <Choice
          id={'scTargetScenario' + i}
          label="Сценарий проекта"
          items={pairs(E.targetScenarioOptions(t, buffer, x.kind))}
          value={x.scenarioId}
          disabled={ro}
          onChange={(v) => update((b) => E.targetScenario(b, i, v))}
        />
        {x.kind === 'scenario_status' ? (
          <Choice
            id={'scTargetStatus' + i}
            label="Статус сценария"
            items={pairs(OPTIONS.scenarioStatus)}
            value={x.status}
            disabled={ro}
            onChange={(status) => patch({ status })}
          />
        ) : null}
      </>
    );
  if (x.kind === 'delay')
    return (
      <>
        <Field
          id={'scDelay' + i}
          label="Задержка в секундах"
          type="number"
          min={1}
          max={86400}
          step={1}
          value={x.seconds || ''}
          disabled={ro}
          onChange={(v) => patch({ seconds: Number(v) })}
        />
        <BodyS className="sc-unit">{EDITOR_TEXT.delayUnit}</BodyS>
      </>
    );
  if (x.kind === 'group')
    return (
      <>
        <DevicePick
          id={'scActGroup' + i}
          label="Группа устройств"
          endpoints={E.groupTargetOptions(t, x.group)}
          value={x.group}
          disabled={ro}
          onChange={(group) => patch({ group })}
        />
        <Choice
          id={'scActCommand' + i}
          label="Команда"
          items={pairs(OPTIONS.command)}
          value={x.command}
          disabled={ro}
          onChange={(command) => patch({ command })}
        />
      </>
    );
  if (['push', 'sms'].includes(x.kind))
    return (
      <Field
        id={'scMessage' + i}
        label={'Текст ' + (x.kind === 'push' ? 'push' : 'SMS')}
        value={x.text}
        maxLength={1000}
        placeholder={EDITOR_TEXT.messagePlaceholder}
        disabled={ro}
        onChange={(text) => patch({ text })}
      />
    );
  return (
    <>
      <DevicePick
        id={'scActDevice' + i}
        label="Устройство действия"
        endpoints={E.actionDeviceOptions(t)}
        value={M.endpointValue(t, x.device, x.channel)}
        disabled={ro}
        onChange={(v) => update((b) => E.actionDevice(b, i, v))}
      />
      <Choice
        id={'scActCommand' + i}
        label="Команда"
        items={pairs(OPTIONS.command)}
        value={x.command}
        disabled={ro}
        onChange={(command) => patch({ command })}
      />
    </>
  );
}

function RowTools({ buffer, side, i, ro, update, focus }) {
  if (ro) return null;
  const tools = E.rowTools(buffer, side, i);
  const move = (dir) => {
    const r = E.moveLine(buffer, side, i, dir);
    if (r) update(() => r.buffer, { side, index: r.index });
  };
  const tool = (text, label, onClick, disabled = false) => (
    <Button
      size="xs"
      view="clear"
      className="sc-tool"
      text={text}
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    />
  );
  return (
    <div className="sc-tools">
      {tools.movable ? tool('↑', EDITOR_TEXT.moveUp, () => move(-1), !tools.up) : null}
      {tools.movable ? tool('↓', EDITOR_TEXT.moveDown, () => move(1), !tools.down) : null}
      {tool('×', EDITOR_TEXT.deleteLine, () => {
        focus(null);
        update((b) => E.deleteLine(b, side, i));
      })}
    </div>
  );
}

function Line({ side, item, i, children, tools }) {
  return (
    <div className={'sc-line kind-' + item.kind} data-side={side} data-index={i}>
      <span className="sc-row-type">{rowTypeLabel(item.kind)}</span>
      <div className="sc-line-fields">{children}</div>
      {tools}
    </div>
  );
}

function AddMenu({ side, open, ro, disabled, onToggle, onAdd }) {
  if (ro) return null;
  const off = disabled[side] || {};
  return (
    <div className="sc-add-row">
      <Button
        size="s"
        view="secondary"
        text={side === 'conditions' ? EDITOR_TEXT.addCondition : EDITOR_TEXT.addAction}
        aria-expanded={open}
        onClick={onToggle}
      />
      {open ? (
        <div className="sc-add-menu" role="menu">
          {ADD_MENU[side].map(([kind, label]) => (
            <Button
              key={kind}
              size="s"
              view="clear"
              role="menuitem"
              text={label}
              disabled={!!off[kind]}
              onClick={() => onAdd(kind)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * @param {{ draft: object, opened: {buffer, index, title}, readOnly?: boolean,
 *           nextId: (prefix: string) => string,
 *           onCommit: (scenarios: object[]) => void, onClose: () => void }} props
 */
export function ScenarioEditorDialog({
  draft: t,
  opened,
  readOnly = false,
  nextId,
  onCommit,
  onClose,
}) {
  const [buffer, setBuffer] = useState(opened.buffer);
  const [menu, setMenu] = useState(null);
  const [focusAt, setFocusAt] = useState(null);
  const bodyRef = useRef(null);
  const ro = readOnly;

  const update = (fn, focus = null) => {
    setBuffer((b) => fn(b));
    setFocusAt(focus);
  };

  // Фокус на первое поле добавленной/перемещённой строки (scenarioEditLine).
  useEffect(() => {
    if (!focusAt || !bodyRef.current) return;
    const row = bodyRef.current.querySelector(
      `.sc-line[data-side="${focusAt.side}"][data-index="${focusAt.index}"]`,
    );
    row?.querySelector('.sc-line-fields input, .sc-line-fields button')?.focus();
    setFocusAt(null);
  }, [focusAt, buffer]);

  const add = (side, kind) => {
    setMenu(null);
    const r = E.addLine(buffer, t, side, kind);
    if (r) update(() => r.buffer, { side, index: r.index });
  };

  const commit = () => {
    const r = E.commitScenario(t, buffer, opened.index, nextId);
    if (r.errors) {
      notifyFailure(r.errors.join('\n'));
      return;
    }
    onCommit(r.scenarios);
  };

  const rowTools = (side, i) => (
    <RowTools buffer={buffer} side={side} i={i} ro={ro} update={update} focus={setFocusAt} />
  );
  const condLine = ({ c, i }) => (
    <Line key={'c' + i} side="conditions" item={c} i={i} tools={rowTools('conditions', i)}>
      <ConditionFields t={t} c={c} i={i} ro={ro} update={update} />
    </Line>
  );
  const devices = buffer.conditions.map((c, i) => ({ c, i })).filter((o) => o.c.kind === 'device');
  const join = (index) => {
    const slot = devices.findIndex((o) => o.i === index) - 1;
    return (
      <div className="sc-join" key={'j' + slot}>
        <Choice
          id={'scJoin' + slot}
          label="Связь событий устройств"
          items={pairs(OPTIONS.join)}
          value={buffer.deviceLinks[slot]}
          disabled={ro}
          onChange={(v) => update((b) => E.setJoin(b, slot, v))}
        />
      </div>
    );
  };
  const nonDevice = buffer.conditions
    .map((c, i) => ({ c, i }))
    .filter((o) => o.c.kind !== 'device');
  const groups = M.scenarioGroups(buffer);
  const disabled = E.addMenuDisabled(t);

  const footer = ro ? (
    <Button size="s" view="secondary" text={EDITOR_TEXT.close} onClick={onClose} />
  ) : (
    <>
      <Button size="s" view="secondary" text={EDITOR_TEXT.close} onClick={onClose} />
      <Button size="s" view="accent" text={EDITOR_TEXT.save} onClick={commit} />
    </>
  );

  return (
    <EditorModal
      id="scenario-editor"
      title={ro ? EDITOR_TEXT.titleReadonly : opened.title}
      footer={footer}
      onClose={onClose}
    >
      <div className="sc-editor sc-dialog" ref={bodyRef}>
        <div className="sc-meta">
          <Field
            id="scName"
            label="Название сценария"
            value={buffer.name}
            placeholder={EDITOR_TEXT.namePlaceholder}
            maxLength={160}
            disabled={ro}
            onChange={(name) => update((b) => E.setName(b, name))}
          />
          <ModeBadge mode={E.bufferMode(buffer, t)} />
        </div>
        <section className="sc-block" aria-label={EDITOR_TEXT.ifTitle}>
          <H5 className="sc-block-title">{EDITOR_TEXT.ifTitle}</H5>
          {nonDevice.map((o, j) => (
            <React.Fragment key={'n' + o.i}>
              {j ? <div className="sc-or">{EDITOR_TEXT.or}</div> : null}
              {condLine(o)}
            </React.Fragment>
          ))}
          {nonDevice.length && groups.length ? <div className="sc-or">{EDITOR_TEXT.or}</div> : null}
          {groups.map((g, k) => (
            <React.Fragment key={'g' + g[0].i}>
              {k ? join(g[0].i) : null}
              <div className={g.length > 1 ? 'sc-and-group' : 'sc-single-group'}>
                {g.map((o, j) => (
                  <React.Fragment key={'d' + o.i}>
                    {j ? join(o.i) : null}
                    {condLine(o)}
                  </React.Fragment>
                ))}
              </div>
            </React.Fragment>
          ))}
          <AddMenu
            side="conditions"
            open={menu === 'conditions'}
            ro={ro}
            disabled={disabled}
            onToggle={() => setMenu(menu === 'conditions' ? null : 'conditions')}
            onAdd={(kind) => add('conditions', kind)}
          />
        </section>
        <section className="sc-block" aria-label={EDITOR_TEXT.thenTitle}>
          <H5 className="sc-block-title">{EDITOR_TEXT.thenTitle}</H5>
          {buffer.actions.map((x, i) => (
            <Line key={'a' + i} side="actions" item={x} i={i} tools={rowTools('actions', i)}>
              <ActionFields t={t} buffer={buffer} x={x} i={i} ro={ro} update={update} />
            </Line>
          ))}
          <AddMenu
            side="actions"
            open={menu === 'actions'}
            ro={ro}
            disabled={disabled}
            onToggle={() => setMenu(menu === 'actions' ? null : 'actions')}
            onAdd={(kind) => add('actions', kind)}
          />
        </section>
      </div>
    </EditorModal>
  );
}
