import React, { useEffect, useRef, useState } from 'react';
import { Button, TextArea, TextField } from '@salutejs/sdds-serv';
import { RegistryModal } from './RegistryModal.jsx';
import { apartmentParamsError } from './apartment-params.mjs';

function Field({ label, children }) {
  return (
    <label className="registry-field">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}

// v8.12 openApartmentParams/saveApartmentParams. Форма помнит ревизию, на которой открыта; при её
// смене сервер отвечает CONFLICT и ничего не записывает. run — useRegistry.runApi.
export function ApartmentParamsDialog({ apartment, revision, role, run, error, onClose, onDone }) {
  const [form, setForm] = useState({
    floor: apartment.floor == null ? '' : String(apartment.floor),
    section: apartment.section == null ? '' : String(apartment.section),
    extra: apartment.extra || '',
  });
  const [snapshot, setSnapshot] = useState(revision);
  const [message, setMessage] = useState('');
  // Ошибка модели показывается только после отправки этой формы, а не прежняя ошибка карточки.
  const [tried, setTried] = useState(false);
  const floor = useRef(null);
  useEffect(() => {
    const timer = setTimeout(() => floor.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, []);
  const set = (key) => (event) => setForm((value) => ({ ...value, [key]: event.target.value }));
  async function submit() {
    const local = apartmentParamsError(form);
    if (local) return setMessage(local);
    setMessage('');
    setTried(true);
    const result = await run(async (api) => {
      try {
        return await api.updateApartmentParams({
          role,
          apartmentId: apartment.id,
          ...form,
          expectedRevision: snapshot,
        });
      } catch (e) {
        // Снимок формы устарел: повторная отправка с тем же снимком недоступна.
        if (e.code === 'CONFLICT' || e.outcomeUnknown) setSnapshot(null);
        throw e;
      }
    });
    if (result) onDone(result.message);
  }
  const shown = message || (tried ? error : '');
  return (
    <RegistryModal
      id="apartment-params"
      title={'Параметры квартиры ' + apartment.number}
      onClose={onClose}
      footer={
        <>
          <Button size="s" view="secondary" text="Закрыть" onClick={onClose} />
          <Button
            size="s"
            view="accent"
            text="Сохранить"
            onClick={submit}
            disabled={snapshot == null}
          />
        </>
      }
    >
      <div className="registry-fields">
        <Field label="Квартира">
          <TextField
            aria-label="Квартира"
            value={String(apartment.number)}
            readOnly
            aria-readonly="true"
          />
        </Field>
        <Field label="Этаж">
          <TextField
            ref={floor}
            aria-label="Этаж"
            type="number"
            min="-10"
            max="200"
            step="1"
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
          <TextArea
            aria-label="Дополнительно"
            rows={3}
            maxLength={200}
            value={form.extra}
            onChange={set('extra')}
          />
        </Field>
        <Field label="Внешний ID">
          <TextField
            aria-label="Внешний ID"
            value={apartment.externalId || ''}
            readOnly
            aria-readonly="true"
          />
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
