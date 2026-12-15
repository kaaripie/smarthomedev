import { notifyFailure } from '../notice-channel.ts';
import React, { useEffect, useRef, useState } from 'react';
import { BodyS, Button, TextField } from '@salutejs/sdds-serv';
import { RegistryModal } from './RegistryModal.jsx';
import { addApartmentError } from './apartment-rules.ts';
import { RegistrySelect } from './RegistrySelect.jsx';
import { ASSIGN_TEMPLATE_TEXTS, templateChoices } from '../templates/assignment.ts';

function Field({ label, children }) {
  return (
    <label className="registry-field">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}

// «Добавить квартиру» (v8.12 openAddApartment/commitAddApartment). query — чтение API ЛК,
const NO_TEMPLATE = 'none';

// run — команда через useRegistry.runApi (возвращает undefined при ошибке).
// templates — опубликованные шаблоны объекта из реестра; передаются, только если у сессии есть
// право назначать шаблон. Поле «Шаблон» необязательное: «Без шаблона» – квартира без назначения.
export function AddApartmentDialog({
  role,
  objectLabel,
  rows,
  templates,
  query,
  run,
  onClose,
  onDone,
}) {
  const [form, setForm] = useState({ number: '', floor: '', section: '1', extra: '' });
  // SDDS Select не показывает пустое значение – «Без шаблона» хранится как NO_TEMPLATE.
  const [templateId, setTemplateId] = useState(NO_TEMPLATE);
  const choices = templates ? templateChoices(templates) : null;
  const [externalId, setExternalId] = useState('');
  const [revision, setRevision] = useState(null);
  const number = useRef(null);
  useEffect(() => {
    let live = true;
    query((api) => api.suggestApartmentExternalId({ role }))
      .then((result) => {
        if (!live) return;
        setRevision(result.revision);
        setExternalId(result.externalId);
      })
      .catch((e) => live && notifyFailure(e.message || 'Ошибка операции'));
    setTimeout(() => number.current?.focus(), 0);
    return () => {
      live = false;
    };
  }, [query, role]);
  const set = (key) => (event) => setForm((value) => ({ ...value, [key]: event.target.value }));
  async function submit() {
    const local = addApartmentError(form, new Set(rows.map((row) => String(row.number))));
    if (local) return notifyFailure(local);
    const result = await run(async (api) => {
      try {
        return await api.createApartment({
          role,
          ...form,
          externalId,
          ...(templateId !== NO_TEMPLATE ? { templateId } : {}),
          expectedRevision: revision,
        });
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
        {choices && (
          // Подпись – та же, что у соседних полей (не внешняя подпись Select другого кегля);
          // доступное имя селекту без внешней подписи SDDS даёт placeholder (как у компактных фильтров),
          // значение всегда выбрано («Без шаблона»), поэтому placeholder не виден.
          <div className="registry-field">
            <span className="field-label" aria-hidden="true">
              Шаблон
            </span>
            <RegistrySelect
              label="Шаблон"
              showLabel={false}
              placeholder="Шаблон"
              value={templateId}
              options={[{ value: NO_TEMPLATE, label: ASSIGN_TEMPLATE_TEXTS.skip }, ...choices]}
              onChange={setTemplateId}
            />
          </div>
        )}
        <Field label="Внешний ID">
          <TextField aria-label="Внешний ID" value={externalId} readOnly aria-readonly="true" />
        </Field>
      </div>
    </RegistryModal>
  );
}
