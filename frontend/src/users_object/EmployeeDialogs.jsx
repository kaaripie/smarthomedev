// Окна реестра сотрудников (прототип v8.12): openEmployeeForm/commitEmployeeForm, editUser/saveUser,
// deactivate, restoreUser, rosterAssignObjects. Поля и разрешённые роли приходят из API ЛК;
// проверки выполняет сервер, окно показывает его ответ без частичного применения.
import React, { useEffect, useState } from 'react';
import { Button, TextField } from '@salutejs/sdds-serv';
import {
  CheckList,
  Dialog,
  ErrorNote,
  Field,
  Loading,
  RoleBadges,
  toggleIn,
  useApiQuery,
} from './common.jsx';
import { teamUi } from './team-texts.mjs';

function Input({ label, value, onChange, maxLength, placeholder, type = 'text' }) {
  return (
    <Field label={label}>
      <TextField
        aria-label={label}
        type={type}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

// Создание / редактирование сотрудника. fromTeam – вызов из «Состав команды» (кнопка «Назад к команде»).
export function EmployeeFormDialog({
  api,
  identity,
  objectId,
  personId,
  fromTeam,
  onSaved,
  onBack,
  onClose,
}) {
  const form = useApiQuery(
    () => api.getEmployeeForm({ ...identity, objectId, ...(personId ? { personId } : {}) }),
    [api, identity.actorId, identity.role, objectId, personId],
  );
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState(null);
  const [duplicate, setDuplicate] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (form.data)
      setDraft({
        givenName: form.data.givenName,
        surname: form.data.surname,
        email: form.data.email,
        roles: form.data.roleOptions.filter((o) => o.checked).map((o) => o.id),
      });
  }, [form.data]);

  if (duplicate)
    return (
      <Dialog
        id="uo-employee-duplicate"
        title={teamUi.duplicateTitle}
        onClose={onClose}
        confirm={fromTeam ? { label: teamUi.toTeam, onClick: onBack } : undefined}
      >
        <p>
          {duplicate.name} · {duplicate.email}
        </p>
        <p>
          {teamUi.duplicateLead}
          {duplicate.hint}
        </p>
      </Dialog>
    );
  if (form.error)
    return (
      <Dialog id="uo-employee" title={teamUi.createEmployeeTitle} onClose={onClose}>
        <ErrorNote error={form.error} />
      </Dialog>
    );
  if (!form.data || !draft)
    return (
      <Dialog id="uo-employee" title={teamUi.createEmployeeTitle} onClose={onClose}>
        <Loading />
      </Dialog>
    );
  const data = form.data;
  const set = (key) => (value) => setDraft((d) => ({ ...d, [key]: value }));
  const labels = data.roleOptions.filter((o) => draft.roles.includes(o.id)).map((o) => o.label);

  async function submit() {
    setBusy(true);
    setError(null);
    const payload = {
      ...identity,
      objectId,
      givenName: draft.givenName,
      surname: draft.surname,
      email: draft.email,
      accountRoles: draft.roles,
      expectedRevision: data.revision,
    };
    try {
      const result =
        data.mode === 'edit'
          ? await api.updateEmployee({ ...payload, personId: data.personId, stamp: data.stamp })
          : await api.createEmployee(payload);
      onSaved(result);
    } catch (e) {
      if (e.code === 'CONFLICT' && e.details?.reason === 'employeeExists') setDuplicate(e.details);
      else setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      id="uo-employee"
      title={data.title}
      onClose={onClose}
      extra={
        fromTeam ? (
          <Button size="s" view="secondary" text={teamUi.backToTeam} onClick={onBack} />
        ) : null
      }
      confirm={{ label: data.submitLabel, disabled: busy, onClick: submit }}
    >
      <Input
        label={teamUi.givenName}
        value={draft.givenName}
        maxLength={160}
        placeholder={teamUi.givenNamePlaceholder}
        onChange={set('givenName')}
      />
      <Input
        label={teamUi.surname}
        value={draft.surname}
        maxLength={120}
        placeholder={teamUi.surnamePlaceholder}
        onChange={set('surname')}
      />
      <Input
        label={teamUi.email}
        type="email"
        value={draft.email}
        maxLength={254}
        placeholder={teamUi.emailPlaceholder}
        onChange={set('email')}
      />
      <div className="uo-field">
        <span className="uo-field-label">{teamUi.roles}</span>
        <div className="uo-role-chips">
          {labels.length ? (
            <RoleBadges labels={labels} />
          ) : (
            <span className="uo-muted">{teamUi.rolesEmpty}</span>
          )}
        </div>
        <CheckList
          options={data.roleOptions}
          values={draft.roles}
          onToggle={(id, on) => set('roles')(toggleIn(draft.roles, id, on))}
        />
      </div>
      <p className="uo-muted">{teamUi.employeeNote}</p>
      <ErrorNote error={error} />
    </Dialog>
  );
}

// «Роли и доступы: ФИО» (editUser / saveUser) – только Администратор.
export function EmployeeAccessDialog({ api, identity, objectId, personId, onSaved, onClose }) {
  const view = useApiQuery(
    () => api.getEmployeeAccess({ ...identity, objectId, personId }),
    [api, identity.actorId, identity.role, objectId, personId],
  );
  const [roles, setRoles] = useState([]);
  const [objects, setObjects] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!view.data) return;
    setRoles(view.data.roleOptions.filter((o) => o.checked).map((o) => o.id));
    setObjects(view.data.objectOptions.filter((o) => o.checked).map((o) => o.id));
  }, [view.data]);
  if (!view.data)
    return (
      <Dialog id="uo-access" title={teamUi.objectAccess} onClose={onClose}>
        {view.error ? <ErrorNote error={view.error} /> : <Loading />}
      </Dialog>
    );
  const data = view.data;

  async function submit() {
    if (data.isAdmin) return onClose();
    setBusy(true);
    setError(null);
    try {
      onSaved(
        await api.updateEmployeeAccess({
          ...identity,
          objectId,
          personId,
          signature: data.signature,
          accountRoles: roles,
          accessObjectIds: objects,
          expectedRevision: data.revision,
        }),
      );
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      id="uo-access"
      title={data.title}
      onClose={onClose}
      confirm={{ label: teamUi.save, disabled: busy, onClick: submit }}
    >
      <p>{data.email}</p>
      {data.isAdmin ? (
        <p className="uo-notice">{teamUi.adminNotice}</p>
      ) : (
        <>
          <CheckList
            legend={teamUi.accountRoles}
            options={data.roleOptions}
            values={roles}
            onToggle={(id, on) => setRoles((v) => toggleIn(v, id, on))}
          />
          <CheckList
            legend={teamUi.objects}
            options={data.objectOptions.map((o) => ({ id: o.id, label: o.name }))}
            values={objects}
            onToggle={(id, on) => setObjects((v) => toggleIn(v, id, on))}
          />
        </>
      )}
      <p className="uo-muted">{teamUi.accessNote}</p>
      <ErrorNote error={error} />
    </Dialog>
  );
}

// «Деактивировать во всех объектах».
export function DeactivateDialog({ person, busy, error, onConfirm, onClose }) {
  return (
    <Dialog
      id="uo-deactivate"
      title={teamUi.deactivateTitle}
      onClose={onClose}
      confirm={{ label: teamUi.deactivate, danger: true, disabled: busy, onClick: onConfirm }}
    >
      <p>
        {person.name} · {person.email}
      </p>
      <p className="uo-notice uo-notice-warn">{teamUi.deactivateNotice}</p>
      <ErrorNote error={error} />
    </Dialog>
  );
}

// «Восстановить аккаунт»: объекты выбираются заново, по умолчанию – текущий.
export function RestoreDialog({
  person,
  objectOptions,
  objectId,
  busy,
  error,
  onConfirm,
  onClose,
}) {
  const [objects, setObjects] = useState(
    objectOptions.some((o) => o.id === objectId) ? [objectId] : [],
  );
  return (
    <Dialog
      id="uo-restore"
      title={teamUi.restoreTitle}
      onClose={onClose}
      confirm={{ label: teamUi.restore, disabled: busy, onClick: () => onConfirm(objects) }}
    >
      <p>
        {person.email} · ID {person.id}
        {teamUi.restoreIdKept}
      </p>
      <CheckList
        options={objectOptions.map((o) => ({ id: o.id, label: o.name }))}
        values={objects}
        onToggle={(id, on) => setObjects((v) => toggleIn(v, id, on))}
      />
      <p className="uo-muted">{teamUi.restoreNote}</p>
      <ErrorNote error={error} />
    </Dialog>
  );
}

// «Добавить сотрудников в объекты» для выбранных в реестре.
export function RosterObjectsDialog({ count, objectOptions, busy, error, onConfirm, onClose }) {
  const [objects, setObjects] = useState([]);
  return (
    <Dialog
      id="uo-roster"
      title={teamUi.rosterTitle}
      onClose={onClose}
      confirm={{ label: teamUi.rosterConfirm, disabled: busy, onClick: () => onConfirm(objects) }}
    >
      <p>
        {teamUi.rosterLead}
        {count}
        {teamUi.rosterLeadTail}
      </p>
      <CheckList
        options={objectOptions.map((o) => ({ id: o.id, label: o.name }))}
        values={objects}
        onToggle={(id, on) => setObjects((v) => toggleIn(v, id, on))}
      />
      <ErrorNote error={error} />
    </Dialog>
  );
}
