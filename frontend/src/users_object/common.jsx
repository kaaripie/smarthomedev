// Общие элементы предметных страниц UC-01. Данные – только из applicationApi (props.api).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BodyS, Button, H3, H4, Modal, Note } from '@salutejs/sdds-serv';
import { ui } from './texts.mjs';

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

export function Heading({ title, subtitle, actions }) {
  return (
    <div className="uo-heading">
      <div>
        <H3 role="heading" aria-level={1}>
          {title}
        </H3>
        {subtitle && <BodyS className="uo-muted">{subtitle}</BodyS>}
      </div>
      {actions && <div className="uo-actions">{actions}</div>}
    </div>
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
  return <Note role="alert" view="negative" size="s" text={error.message || String(error)} />;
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

export function Dialog({ id, title, children, onClose, confirm }) {
  return (
    <Modal id={id} opened withBlur closeOnEsc closeOnOverlayClick={false} onClose={onClose}>
      <section className="uo-modal" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}>
        <H4 id={`${id}-title`} role="heading" aria-level={2}>
          {title}
        </H4>
        <div className="uo-modal-body">{children}</div>
        <div className="uo-modal-footer">
          <Button view="secondary" text={ui.close} onClick={onClose} />
          {confirm && (
            <Button
              view="primary"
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
        <span key={label} className="uo-badge">
          {label}
        </span>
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
