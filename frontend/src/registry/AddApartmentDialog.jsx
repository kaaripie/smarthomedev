import React, { useEffect, useRef, useState } from 'react';
import { BodyS, Button, TextField } from '@salutejs/sdds-serv';
import { RegistryModal } from './RegistryModal.jsx';
import { addApartmentError } from './apartment-rules.mjs';

function Field({ label, children }) {
  return (
    <label className="registry-field">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}

// «Добавить квартиру» (v8.12 openAddApartment/commitAddApartment). query — чтение API ЛК,
// run — команда через useRegistry.runApi (возвращает undefined при ошибке).
export function AddApartmentDialog({
  role,
  objectLabel,
  rows,
  query,
  run,
  error,
  onClose,
  onDone,
}) {
  const [form, setForm] = useState({ number: '', floor: '', section: '1', extra: '' });
  const [externalId, setExternalId] = useState('');
  const [revision, setRevision] = useState(null);
  const [message, setMessage] = useState('');
  const number = useRef(null);
  useEffect(() => {
    let live = true;
    query((api) => api.suggestApartmentExternalId({ role }))
      .then((result) => {
        if (!live) return;
        setRevision(result.revision);
        setExternalId(result.externalId);
      })
      .catch((e) => live && setMessage(e.message || 'Ошибка операции'));
    setTimeout(() => number.current?.focus(), 0);
    return () => {
      live = false;
    };
  }, [query, role]);
  const set = (key) => (event) => setForm((value) => ({ ...value, [key]: event.target.value }));
  async function submit() {
    const local = addApartmentError(form, new Set(rows.map((row) => String(row.number))));
    if (local) return setMessage(local);
    setMessage('');
    const result = await run(async (api) => {
      try {
        return await api.createApartment({ role, ...form, externalId, expectedRevision: revision });
      } catch (e) {
        // Снимок формы устарел: повторная отправка с тем же снимком недоступна.
        if (e.code === 'CONFLICT' || e.outcomeUnknown) {
          setRevision(null);
          setExternalId('');
        }
        throw e;
      }
    });
    if (result) onDone(result.message);
  }
  const shown = message || error;
  return (
    <RegistryModal
      id="registry-add-apartment"
      title="Добавить квартиру"
      onClose={onClose}
      footer={
        <>
          <Button size="s" view="secondary" text="Закрыть" onClick={onClose} />
          <Button
            size="s"
            view="accent"
            text="Добавить квартиру"
            onClick={submit}
            disabled={!externalId}
          />
        </>
      }
    >
      <BodyS className="muted">{objectLabel}</BodyS>
      <div className="registry-fields">
        <Field label="Квартира">
          <TextField
            ref={number}
            aria-label="Квартира"
            value={form.number}
            maxLength={80}
            autoComplete="off"
            onChange={set('number')}
          />
        </Field>
        <Field label="Этаж">
          <TextField
            aria-label="Этаж"
            type="number"
            step="1"
            min="-10"
            max="200"
            inputMode="numeric"
            value={form.floor}
            onChange={set('floor')}
          />
        </Field>
        <Field label="Секция">
          <TextField
            aria-label="Секция"
            type="number"
            min="1"
            max="50"
            step="1"
            required
            value={form.section}
            onChange={set('section')}
          />
        </Field>
        <Field label="Дополнительно">
          <TextField
            aria-label="Дополнительно"
            value={form.extra}
            maxLength={200}
            autoComplete="off"
            onChange={set('extra')}
          />
        </Field>
        <Field label="Внешний ID">
          <TextField aria-label="Внешний ID" value={externalId} readOnly aria-readonly="true" />
        </Field>
      </div>
      {shown && (
        <div role="alert" className="registry-notice-warn">
          {shown}
        </div>
      )}
    </RegistryModal>
  );
}
