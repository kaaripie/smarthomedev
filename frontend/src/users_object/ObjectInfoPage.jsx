// «Об объекте», «Помещения» (гостиничный объект) и окно «Добавить объект» (UC-01).
// Эталон – прототип v8.12: info(), saveObjectInfo(), hotel(), newObject().
import React, { useEffect, useState } from 'react';
import { Badge, BodyS, Button, H4, Select, TextField } from '@salutejs/sdds-serv';
import { DangerButton } from '../DangerButton.jsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.jsx';
import { objectLifecycleTexts as lifeTexts } from './object-lifecycle.ts';
import { SELECT_LIST_PROPS, keepDialogOnListEscape } from '../ui/select-list.ts';
import { Dialog, ErrorNote, Field, Heading, Loading, useApiQuery } from './common.jsx';
import { ui } from './texts.ts';
import './users-object.css';

function Input({ label, value, onChange, maxLength, readOnly, disabled }) {
  return (
    <Field label={label}>
      <TextField
        aria-label={label}
        value={value}
        maxLength={maxLength}
        disabled={disabled}
        readOnly={readOnly}
        aria-readonly={readOnly || undefined}
        onChange={onChange ? (e) => onChange(e.target.value) : undefined}
      />
    </Field>
  );
}

/**
 * @param {{
 *   api: { getObjectInfo: Function, updateObjectInfo: Function },
 *   identity: { role?: string, actorId?: string },
 *   objectId: string,
 *   onChanged?: (result) => void, // после сохранения: оболочка обновляет getWorkspace (имя объекта)
 *   onArchived?: (result) => void, // Р-04: объект в архиве – оболочка обновляет шапку
 *   onRemoved?: (result) => void, // Р-04: объект удалён – оболочка уходит на доступный объект
 * }} props
 */
export function ObjectInfoPage({
  api,
  identity = {},
  objectId,
  onChanged,
  onArchived,
  onRemoved,
  onRefresh,
}) {
  const info = useApiQuery(
    () => api.getObjectInfo({ ...identity, objectId }),
    [api, identity.role, identity.actorId, objectId],
  );
  const [draft, setDraft] = useState(null);
  const [contact, setContact] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // Р-04: открытое подтверждение – 'deleteObject' или 'archiveObject'.
  const [confirm, setConfirm] = useState(null);
  useEffect(() => {
    if (info.data) {
      setDraft({ ...info.data.object });
      setContact(info.data.residentContact || null);
    }
  }, [info.data]);

  if (info.error && !info.data) return <ErrorNote error={info.error} />;
  if (!info.data || !draft) return <Loading />;
  const { object, editable } = info.data;
  const lifecycle = info.data.lifecycle || null;
  const lifeAction = lifecycle?.actions?.[0] || null;
  const set = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const result = await api.updateObjectInfo({
        ...identity,
        objectId,
        name: draft.name,
        address: draft.address,
        customer: draft.customer,
        expectedRevision: info.data.revision,
      });
      info.reload();
      onChanged?.(result);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  async function saveContact() {
    setBusy(true);
    setError(null);
    try {
      await api.updateOrganizationContact({
        ...identity,
        objectId,
        ...contact,
        expectedRevision: info.data.revision,
      });
      info.reload();
      onChanged?.({});
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function applyLifecycle() {
    const remove = confirm === 'deleteObject';
    setBusy(true);
    setError(null);
    try {
      const command = remove ? api.deleteObject : api.archiveObject;
      const result = await command({ ...identity, objectId, expectedRevision: info.data.revision });
      setConfirm(null);
      if (remove) onRemoved?.(result);
      else {
        info.reload();
        onArchived?.(result);
      }
    } catch (e) {
      setConfirm(null);
      setError(e);
      info.reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="uo-page" aria-busy={info.loading || busy}>
      <Heading
        title={object.name}
        onRefresh={onRefresh}
        actions={
          lifecycle?.archived ? (
            <Badge
              size="m"
              view="default"
              appearance="transparent"
              text={lifeTexts.archivedBadge}
            />
          ) : null
        }
      />
      {lifecycle?.archived && <BodyS className="uo-muted">{lifeTexts.archivedNote}</BodyS>}
      <section className="uo-card uo-object-card">
        <div className="uo-fields">
          <Input
            label={ui.fieldName}
            value={draft.name}
            maxLength={160}
            readOnly={!editable}
            onChange={editable ? set('name') : undefined}
          />
          <Input
            label={ui.fieldAddress}
            value={draft.address}
            maxLength={300}
            readOnly={!editable}
            onChange={editable ? set('address') : undefined}
          />
          <Input
            label={ui.fieldCustomer}
            value={draft.customer}
            maxLength={200}
            readOnly={!editable}
            onChange={editable ? set('customer') : undefined}
          />
          <Input label={ui.fieldIntegrator} value={object.integrator} disabled />
          <Input label={ui.fieldId} value={object.id} disabled />
        </div>
        {editable && (
          <div className="uo-saveline">
            <Button size="s" view="accent" text={ui.save} disabled={busy} onClick={save} />
          </div>
        )}
        <ErrorNote error={error} />
      </section>
      {identity.role === 'dev' && contact && (
        <section className="uo-card" aria-label="Контакты организации для жителей">
          <H4 as="h2">Контакты организации для жителей</H4>
          <BodyS>
            Эти контакты застройщика увидит житель по действующему приглашению, если ответственный
            менеджер не назначен.
          </BodyS>
          <div className="uo-fields">
            {[
              ['phone', 'Телефон организации', 30],
              ['email', 'Почта организации', 120],
              ['hours', 'Часы связи', 80],
            ].map(([k, label, max]) => (
              <Input
                key={k}
                label={label}
                maxLength={max}
                value={contact[k] || ''}
                onChange={(v) => setContact((old) => ({ ...old, [k]: v }))}
              />
            ))}
          </div>
          <Button
            size="s"
            view="accent"
            text="Сохранить контакты организации"
            disabled={busy}
            onClick={saveContact}
          />
        </section>
      )}
      {lifeAction && (
        <section className="uo-card uo-lifecycle" aria-labelledby="uo-lifecycle-title">
          <H4 id="uo-lifecycle-title" as="h2">
            {lifeTexts.section}
          </H4>
          <BodyS>
            {lifeAction === 'deleteObject'
              ? lifeTexts.deleteHint
              : lifeTexts.archiveHint(lifecycle.shipped)}
          </BodyS>
          <div className="uo-saveline">
            <DangerButton
              size="s"
              text={
                lifeAction === 'deleteObject' ? lifeTexts.deleteAction : lifeTexts.archiveAction
              }
              disabled={busy}
              onClick={() => setConfirm(lifeAction)}
            />
          </div>
        </section>
      )}
      {confirm && (
        <ConfirmDialog
          id={confirm === 'deleteObject' ? 'uo-delete-object' : 'uo-archive-object'}
          title={
            confirm === 'deleteObject'
              ? lifeTexts.deleteTitle(object.name)
              : lifeTexts.archiveTitle(object.name)
          }
          text={
            confirm === 'deleteObject'
              ? lifeTexts.deleteBody(lifecycle.apartments)
              : lifeTexts.archiveBody
          }
          cancelLabel={lifeTexts.cancel}
          confirmLabel={
            confirm === 'deleteObject' ? lifeTexts.deleteConfirm : lifeTexts.archiveConfirm
          }
          busy={busy}
          onConfirm={applyLifecycle}
          onClose={() => setConfirm(null)}
        />
      )}
    </div>
  );
}

/** Экран гостиничного объекта (hotel() прототипа). Данные – из getWorkspace оболочки. */
export function HotelPage({ objectName }) {
  return (
    <div className="uo-page">
      <Heading title={objectName} subtitle={ui.hotelSubtitle} />
      <section className="uo-card">
        <H4 role="heading" aria-level={2}>
          {ui.hotelCardTitle}
        </H4>
        <BodyS>{ui.hotelCardText}</BodyS>
      </section>
    </div>
  );
}

/**
 * Окно «Добавить объект». Оболочка показывает его только при workspace.canCreateObject.
 * При открытии резервирует идентификатор (reserveObjectId), как прототип (nextId при открытии).
 * @param {{
 *   api: { reserveObjectId: Function, createObject: Function },
 *   identity: { role?: string, actorId?: string },
 *   revision: number, // workspace.revision
 *   onCreated: (result: { object: { id, name, type }, page: string, revision: number }) => void,
 *   onClose: () => void,
 * }} props
 */
export function AddObjectDialog({ api, identity = {}, revision, onCreated, onClose }) {
  const [reserved, setReserved] = useState(null);
  const [form, setForm] = useState({ type: 'apt', name: '', address: '', customer: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    api.reserveObjectId({ ...identity, expectedRevision: revision }).then(
      (result) => alive && setReserved(result),
      (e) => alive && setError(e),
    );
    return () => {
      alive = false;
    };
    // Резерв – один раз на открытие окна.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const result = await api.createObject({
        ...identity,
        objectId: reserved.objectId,
        ...form,
        expectedRevision: reserved.revision,
      });
      onCreated(result);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      id="uo-add-object"
      title={ui.addObjectTitle}
      onClose={onClose}
      confirm={{ label: ui.create, disabled: busy || !reserved, onClick: create }}
    >
      <div className="uo-fields">
        <Field label={ui.fieldType}>
          <div onKeyDown={keepDialogOnListEscape}>
            <Select
              {...SELECT_LIST_PROPS}
              aria-label={ui.fieldType}
              items={[
                { value: 'apt', label: ui.aptSubtitle },
                { value: 'hotel', label: ui.hotelSubtitle },
              ]}
              value={form.type}
              onChange={(...args) => {
                const next = args.find((item) => item === 'apt' || item === 'hotel');
                if (next) set('type')(next);
              }}
            />
          </div>
        </Field>
        <Input label={ui.fieldName} value={form.name} maxLength={160} onChange={set('name')} />
        <Input
          label={ui.fieldAddress}
          value={form.address}
          maxLength={300}
          onChange={set('address')}
        />
        <Input
          label={ui.fieldCustomer}
          value={form.customer}
          maxLength={200}
          onChange={set('customer')}
        />
        <Input label={ui.fieldIntegrator} value={reserved?.integrator || ''} readOnly />
        <Input label={ui.fieldId} value={reserved?.objectId || ''} readOnly />
      </div>
      <ErrorNote error={error} />
    </Dialog>
  );
}
