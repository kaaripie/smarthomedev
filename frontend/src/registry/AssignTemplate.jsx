// «Назначить шаблон» в карточке квартиры без шаблона: предпросмотр и назначение – те же команды
// ЛК, что у массового назначения реестра (previewAssignment → assign, kind 'template'), без
// отдельной логики. Варианты – опубликованные неархивные шаблоны объекта из реестра.
import React, { useState } from 'react';
import { BodyS, Button, H5 } from '@salutejs/sdds-serv';
import { RegistrySelect } from './RegistrySelect.jsx';
import { RegistryModal } from './RegistryModal.jsx';
import { ASSIGN_TEMPLATE_TEXTS, templateChoices } from '../templates/assignment.ts';

export function AssignTemplate({ model, role, apartment }) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const choices = templateChoices(model.registry.templates);
  const item = model.preview?.items?.find((entry) => entry.id === apartment.id);
  const ready = open && model.preview?.kind === 'template' && item;
  const chosen = choices.find((option) => option.value === target);
  async function start() {
    setTarget('');
    setOpen(true);
    await model.prepare({ role, kind: 'template', ids: [apartment.id] });
  }
  function close() {
    setOpen(false);
    model.invalidate();
  }
  async function confirm() {
    const result = await model.assign(
      target,
      ASSIGN_TEMPLATE_TEXTS.assigned(apartment.number, chosen.label),
    );
    if (result) setOpen(false);
  }
  return (
    <section className="assign-template" aria-label="Шаблон квартиры">
      <H5 role="heading" aria-level={3}>
        {ASSIGN_TEMPLATE_TEXTS.none}
      </H5>
      <BodyS className="muted">
        {choices.length
          ? 'Назначьте опубликованный шаблон объекта, чтобы наладчик мог начать сборку.'
          : ASSIGN_TEMPLATE_TEXTS.noTemplates}
      </BodyS>
      <Button
        size="s"
        view="accent"
        text="Назначить шаблон"
        disabled={model.busy || !choices.length}
        onClick={start}
      />
      {open && (
        <RegistryModal
          id="apartment-assign-template"
          title="Назначить шаблон"
          onClose={close}
          footer={
            <>
              <Button
                size="s"
                view="secondary"
                text="Закрыть"
                disabled={model.busy}
                onClick={close}
              />
              <Button
                size="s"
                view="accent"
                text="Подтвердить назначение"
                disabled={!ready || !item.eligible || !chosen || model.busy}
                onClick={confirm}
              />
            </>
          }
        >
          {!ready ? (
            !model.error && <BodyS role="status">Проверка доступности…</BodyS>
          ) : (
            <>
              {!item.eligible && <BodyS className="assign-template-error">{item.reason}</BodyS>}
              <RegistrySelect
                label="Шаблон"
                placeholder="Выберите шаблон"
                value={target}
                options={choices}
                onChange={setTarget}
                disabled={!item.eligible}
              />
              <BodyS className="muted">
                {chosen
                  ? ASSIGN_TEMPLATE_TEXTS.confirmOne(apartment.number, chosen.label)
                  : 'Выберите шаблон и подтвердите назначение.'}
              </BodyS>
            </>
          )}
        </RegistryModal>
      )}
    </section>
  );
}
