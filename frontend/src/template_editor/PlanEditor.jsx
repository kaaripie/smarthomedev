/**
 * Вкладка «Размещение» (planEditor / plan / pinSizePanel / pinNotesPanel прототипа v8.12)
 * и окно «Выпуск редакции vN.M». Состояние — в сеансе редактора; здесь только разметка и ввод.
 */
import React, { useRef, useState } from 'react';
import { BodyS, BodyXS, Button, H4, H5, TextArea } from '@salutejs/sdds-serv';
import {
  LAYOUT_TEXT as T,
  PIN_NOTE_MAX,
  PLAN_IMAGE_TYPES,
  freeNotePins,
  isPinKey,
  isRoomPin,
  notedPins,
  pinDeviceNames,
  pinHasNote,
  pinNoteHeading,
  pinPosition,
  pinSize,
  pointerToPercent,
  unpinnedPositions,
  unpinnedRooms,
} from './layout.mjs';
import { Pick } from './Pick.jsx';
import { EditorModal } from './EditorDialogs.jsx';

function SamplePlan() {
  return (
    <svg viewBox="0 0 700 470" aria-label={T.planSample}>
      <path
        d="M50 40H650V430H50ZM50 295H335V430M335 40V240H650M490 240V430"
        stroke="#a8b1bc"
        strokeWidth="7"
        fill="none"
      />
      <g fill="#8b98a7" fontSize="17">
        <text x="90" y="160">
          Кухня-гостиная
        </text>
        <text x="395" y="140">
          Комната
        </text>
        <text x="540" y="340">
          Санузел
        </text>
      </g>
    </svg>
  );
}

/** Схема с ярлыками. interactive — перетаскивание указателем и стрелками (шаг 1%). */
export function PlanBoard({ draft, interactive, session }) {
  const ref = useRef(null);
  const size = pinSize(draft).toLowerCase();
  return (
    <div className={'te-plan' + (interactive ? '' : ' te-plan-ro')} ref={ref} data-testid="plan">
      {draft.image ? <img src={draft.image} alt={T.planAlt} /> : <SamplePlan />}
      {(draft.pins || []).map((pin, i) => {
        const note = pinHasNote(pin);
        const cls =
          'te-pin' + (isRoomPin(pin) ? ' room' : '') + ' pin-' + size + (note ? ' has-note' : '');
        const style = { left: pin.x + '%', top: pin.y + '%' };
        if (!interactive)
          return (
            <span
              key={pin.code}
              className={cls}
              style={style}
              title={note ? T.noteTitle : undefined}
            >
              {pin.code}
            </span>
          );
        return (
          <span
            key={pin.code}
            className={cls}
            style={style}
            title={note ? T.noteTitle : undefined}
            tabIndex={0}
            role="button"
            aria-label={T.pinAria(pin)}
            data-index={i}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture?.(e.pointerId);
              e.currentTarget.dataset.drag = '1';
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.dataset.drag !== '1' || !ref.current) return;
              const p = pointerToPercent(ref.current.getBoundingClientRect(), e.clientX, e.clientY);
              session.movePin(i, p.x, p.y);
            }}
            onPointerUp={(e) => {
              delete e.currentTarget.dataset.drag;
            }}
            onKeyDown={(e) => {
              if (!isPinKey(e.key)) return;
              e.preventDefault();
              session.nudgePin(i, e.key);
            }}
          >
            {pin.code}
          </span>
        );
      })}
    </div>
  );
}

function PinSizePanel({ draft, edit, session }) {
  const current = pinSize(draft);
  return (
    <div className="te-pin-size">
      <span>{T.pinSizeTitle}</span>
      <span className="te-size-switch" role="group" aria-label={T.pinSizeAria}>
        {['S', 'M', 'L'].map((v) =>
          edit ? (
            <button
              type="button"
              key={v}
              className={current === v ? 'active' : ''}
              aria-pressed={current === v}
              onClick={() => session.setPinSize(v)}
            >
              {v}
            </button>
          ) : (
            <span key={v} className={'te-size-fixed' + (current === v ? ' active' : '')}>
              {v}
            </span>
          ),
        )}
      </span>
    </div>
  );
}

function NoteHead({ cat, draft, pin }) {
  return (
    <div className="te-pin-note-head">
      <b>{pinNoteHeading(cat, draft, pin)}</b>{' '}
      <span className="te-muted">{pinDeviceNames(cat, draft, pinPosition(draft, pin))}</span>
    </div>
  );
}

function PinNotesPanel({ cat, draft, edit, session, confirm }) {
  const noted = notedPins(draft);
  const free = freeNotePins(draft);
  const [pick, setPick] = useState('');
  if (!edit) {
    const filled = noted.filter(pinHasNote);
    if (!filled.length) return null;
    return (
      <div className="te-pin-notes">
        <H5>{T.notesTitle}</H5>
        {filled.map((pin) => (
          <div className="te-pin-note-item" key={pin.code}>
            <NoteHead cat={cat} draft={draft} pin={pin} />
            <p className="te-pin-note-text">{pin.note}</p>
          </div>
        ))}
      </div>
    );
  }
  const chosen = free.some((p) => p.code === pick) ? pick : free[0]?.code || '';
  return (
    <div className="te-pin-notes">
      <H5>{T.notesTitle}</H5>
      <BodyS className="te-muted">{T.notesIntro}</BodyS>
      {free.length ? (
        <div className="te-pin-note-add">
          <Pick
            id="te-pin-note-pick"
            label={T.notePick}
            value={chosen}
            items={free.map((pin) => ({ value: pin.code, label: pinNoteHeading(cat, draft, pin) }))}
            onChange={setPick}
          />
          <Button
            size="s"
            view="secondary"
            text={T.noteAdd}
            onClick={() => {
              session.addPinNote(chosen);
              setTimeout(() => document.getElementById('te-pin-note-' + chosen)?.focus(), 0);
            }}
          />
        </div>
      ) : (
        <BodyS className="te-muted">
          {(draft.pins || []).some((pin) => pinPosition(draft, pin))
            ? T.notesAllDone
            : T.notesNoPins}
        </BodyS>
      )}
      {noted.map((pin) => (
        <div className="te-pin-note-item" key={pin.code}>
          <NoteHead cat={cat} draft={draft} pin={pin} />
          <TextArea
            id={'te-pin-note-' + pin.code}
            rows={4}
            maxLength={PIN_NOTE_MAX}
            aria-label={T.noteAria(pinNoteHeading(cat, draft, pin))}
            value={pin.note}
            onChange={(e) => session.setPinNote(pin.code, e.target.value)}
          />
          <div className="te-row-spread">
            <BodyXS className="te-muted">{pin.note.length + ' / ' + PIN_NOTE_MAX}</BodyXS>
            <Button
              view="clear"
              size="s"
              text={T.noteRemove}
              onClick={() => {
                const text = session.removePinNoteConfirm(pin.code);
                if (!text) session.removePinNote(pin.code);
                else confirm(text, () => session.removePinNote(pin.code));
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * @param {{ cat, draft, readOnly: boolean, session, confirm: (text, onYes) => void }} props
 */
export function PlanEditor({ cat, draft, readOnly, session, confirm }) {
  const file = useRef(null);
  const free = unpinnedRooms(draft);
  const edit = !readOnly;
  return (
    <div className="te-card te-plan-card" data-testid="plan-editor">
      <div className="te-card-head">
        <H4>{T.title}</H4>
        {edit ? (
          <Button size="s" view="secondary" text={T.upload} onClick={() => file.current?.click()} />
        ) : null}
      </div>
      <BodyS className="te-muted">{edit ? T.intro : T.readonlyIntro}</BodyS>
      {edit ? (
        <>
          <input
            ref={file}
            type="file"
            accept={PLAN_IMAGE_TYPES.join(',')}
            hidden
            data-testid="plan-file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f || !session.planFile(f)) return;
              const owner = session.state.view?.template?.id;
              const reader = new FileReader();
              reader.onload = () => {
                // Как в прототипе: результат чтения не применяется, если шаблон уже сменили.
                if (session.state.view?.template?.id === owner) session.setPlanImage(reader.result);
              };
              reader.readAsDataURL(f);
            }}
          />
          <div className="te-actions te-pin-add">
            {unpinnedPositions(draft).map((p) => (
              <Button
                key={p.code}
                size="s"
                view="secondary"
                text={'＋ ' + p.code}
                onClick={() => session.addDevicePin(p.code)}
              />
            ))}
            {free.map((r) => (
              <Button
                key={r.id}
                size="s"
                view="secondary"
                text={'＋ ' + r.name}
                onClick={() => session.addRoomPin(r.id)}
              />
            ))}
          </div>
          {free.length ? null : <BodyS className="te-muted">{T.allRooms}</BodyS>}
          {draft.layoutBehind ? (
            <div className="te-notice warn" role="status">
              {T.behind(draft)}
            </div>
          ) : null}
        </>
      ) : null}
      <PlanBoard draft={draft} interactive={edit} session={session} />
      <PinSizePanel draft={draft} edit={edit} session={session} />
      <PinNotesPanel cat={cat} draft={draft} edit={edit} session={session} confirm={confirm} />
    </div>
  );
}

/** «Актуальная редакция размещения vN.M» в просмотре опубликованной версии (revisionHistoryHTML). */
export function RevisionHistory({ template }) {
  const x = template.revision;
  if (!x) return null;
  return (
    <div className="te-card te-change-report" data-testid="revision-history">
      <H5>{T.historyTitle(template)}</H5>
      <BodyS>{new Date(x.at).toLocaleString('ru-RU') + ' · ' + (x.byName || '')}</BodyS>
      <BodyS>{(x.summary || []).join('; ')}</BodyS>
      <BodyS className="te-muted">{T.historyReason(x)}</BodyS>
    </div>
  );
}

/** Окно «Выпуск редакции vN.M» (publishLayoutRevision → commitLayoutRevision). */
export function LayoutRevisionDialog({ template, preview, busy, onPublish, onClose }) {
  const [reason, setReason] = useState('');
  return (
    <EditorModal
      id="te-layout-revision"
      title={T.revModalTitle(template)}
      onClose={onClose}
      footer={
        <>
          <Button size="s" view="clear" text="Закрыть" onClick={onClose} />
          <Button
            size="s"
            view="accent"
            text={T.revConfirm}
            disabled={busy}
            onClick={() => onPublish(reason)}
          />
        </>
      }
    >
      <H5>{T.revWhat}</H5>
      <ul className="te-list">
        {preview.summary.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
      <BodyS>
        Применится автоматически (комплект не опечатан): <b>{preview.counts.updated}</b>. Готовые
        комплекты не изменяются: <b>{preview.counts.ready}</b> — в карточке появится пометка.
        Отгружено: <b>{preview.counts.shipped}</b>.
      </BodyS>
      {preview.documentWarning ? (
        <div className="te-notice warn" role="status">
          {T.revDocWarning}
        </div>
      ) : null}
      <div className="te-field">
        <TextArea
          label={T.revReason}
          labelPlacement="outer"
          aria-label={T.revReason}
          maxLength={300}
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
    </EditorModal>
  );
}
