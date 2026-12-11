// Общие элементы предметных страниц UC-01. Данные – только из applicationApi (props.api).
import { NegativeNotice } from '../notify.jsx';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, BodyS, Button, Checkbox, H3, H4, Modal, Note, Select } from '@salutejs/sdds-serv';
import { ui } from './texts.ts';
import { ConfirmButton } from '../DangerButton.jsx';

// Чтение через API: устаревшие ответы отбрасываются, ошибки показываются, reload() – повтор.
export function useApiQuery(load, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  const sequence = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);
  useEffect(() => {
    const current = ++sequence.current;
    setState((previous) => ({ ...previous, loading: true }));
    Promise.resolve()
      .then(run)
      .then(
        (data) => current === sequence.current && setState({ data, error: null, loading: false }),
        (error) => current === sequence.current && setState({ data: null, error, loading: false }),
      );
  }, [run, tick]);
  const reload = useCallback(() => setTick((value) => value + 1), []);
  return { ...state, reload };
}

export function Heading({ title, subtitle, actions, onRefresh }) {
  return (
    <header>
      <div className="uo-heading">
        <H3 role="heading" aria-level={1}>
          {title}
        </H3>
        {(actions || onRefresh) && (
          <div className="uo-actions">
            {onRefresh && (
              <Button view="secondary" size="s" text="Обновить данные" onClick={onRefresh} />
            )}
            {actions}
          </div>
        )}
      </div>
      {subtitle && <BodyS className="uo-muted">{subtitle}</BodyS>}
    </header>
  );
}

export function EmptyState({ title, hint }) {
  return (
    <section className="uo-card uo-empty">
      <H4 role="heading" aria-level={2}>
        {title}
      </H4>
      <BodyS className="uo-muted">{hint}</BodyS>
    </section>
  );
}

export function ErrorNote({ error }) {
  if (!error) return null;
  return <NegativeNotice text={error.message || String(error)} />;
}

export function StatusNote({ text }) {
  if (!text) return null;
  return <Note role="status" view="positive" size="s" text={text} />;
}

export function Loading() {
  return (
    <p role="status" className="uo-muted">
      Загрузка данных…
    </p>
  );
}

// Модальное окно прототипа modal(): заголовок, тело, «Закрыть» + основное действие.
// extra – дополнительная кнопка слева в футере («Назад к команде», «К выбору»).
export function Dialog({ id, title, children, onClose, confirm, extra, wide = false }) {
  return (
    // key={id}: SDDS регистрирует окно по id при монтировании; смена шага (форма → «уже существует»,
    // выбор → подтверждение) без перемонтирования ломает закрытие по Esc.
    <Modal
      key={id}
      id={id}
      opened
      withBlur
      closeOnEsc
      closeOnOverlayClick={false}
      onClose={onClose}
    >
      <section
        className={`uo-modal${wide ? ' uo-modal-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
      >
        <H4 id={`${id}-title`} role="heading" aria-level={2}>
          {title}
        </H4>
        <div className="uo-modal-body">{children}</div>
        <div className="uo-modal-footer">
          {extra}
          <Button size="s" view="secondary" text={ui.close} onClick={onClose} />
          {confirm && (
            <ConfirmButton
              size="s"
              danger={confirm.danger}
              text={confirm.label}
              disabled={confirm.disabled}
              onClick={confirm.onClick}
            />
          )}
        </div>
      </section>
    </Modal>
  );
}

export function RoleBadges({ labels }) {
  return (
    <span className="uo-badges">
      {labels.map((label) => (
        <Badge key={label} size="m" appearance="transparent" text={label} />
      ))}
    </span>
  );
}

export function Field({ label, help, children }) {
  return (
    <label className="uo-field">
      <span className="uo-field-label">{label}</span>
      {children}
      {help && <span className="uo-field-help">{help}</span>}
    </label>
  );
}

// SDDS Select не показывает пустое значение: '' контракта ↔ служебное значение в UI.
const EMPTY_VALUE = '__all__';
export function FilterSelect({ label, options, value, onChange }) {
  return (
    <div className="uo-filter" role="group" aria-label={label}>
      <Select
        aria-label={label}
        items={options.map((o) => ({ value: o.id || EMPTY_VALUE, label: o.label }))}
        value={value || EMPTY_VALUE}
        onChange={(...args) => {
          const next = args.find((item) => typeof item === 'string');
          if (next !== undefined) onChange(next === EMPTY_VALUE ? '' : next);
        }}
      />
    </div>
  );
}

// Набор флажков (роли, объекты): [{ id, label, checked?, enabled?, hint? }].
export function CheckList({ legend, options, values, onToggle }) {
  return (
    <fieldset className="uo-checklist">
      {legend && <legend className="uo-subtitle">{legend}</legend>}
      {options.map((o) => (
        <div key={o.id} className="uo-check">
          <Checkbox
            label={o.label}
            checked={values.includes(o.id)}
            disabled={o.enabled === false}
            onChange={(e) => onToggle(o.id, e.target.checked)}
          />
          {o.hint && <small className="uo-muted">{o.hint}</small>}
        </div>
      ))}
    </fieldset>
  );
}

export const toggleIn = (list, id, on) =>
  on ? [...new Set([...list, id])] : list.filter((item) => item !== id);
