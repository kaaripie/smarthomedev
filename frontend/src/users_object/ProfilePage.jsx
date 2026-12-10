// «Мой профиль» (UC-01). Эталон – прототип v8.12: profile(), contactCard(), saveClientContact().
// Контакт для жителей показывается, только если getProfile вернул clientContact (менеджер).
import { useCabinetNotify } from '../notify.jsx';
import React, { useEffect, useState } from 'react';
import { BodyS, Button, H4, TextField } from '@salutejs/sdds-serv';
import {
  EmptyState,
  ErrorNote,
  Field,
  Heading,
  Loading,
  RoleBadges,
  useApiQuery,
} from './common.jsx';
import { teamUi } from './team-texts.mjs';
import { messages, ui } from './texts.mjs';
import './users-object.css';

/**
 * @param {{
 *   api: { getProfile: Function, updateClientContact: Function },
 *   identity: { role?: string, actorId?: string },
 * }} props
 */
export function ProfilePage({ api, identity = {}, objectId, onOpenAllPeople, onRefresh }) {
  const profile = useApiQuery(
    () => api.getProfile({ ...identity, ...(objectId ? { objectId } : {}) }),
    [api, identity.role, identity.actorId, objectId],
  );
  if (profile.error && !profile.data)
    return profile.error.code === 'FORBIDDEN' ? (
      <EmptyState title={profile.error.message} hint="Проверьте доступ к кабинету." />
    ) : (
      <ErrorNote error={profile.error} />
    );
  if (!profile.data) return <Loading />;
  const { account, clientContact, integration } = profile.data;
  return (
    <div className="uo-page">
      <Heading title={ui.profileTitle} subtitle={account.email} onRefresh={onRefresh} />
      <div className="uo-two">
        <section className="uo-card">
          <H4 role="heading" aria-level={2}>
            {account.displayName}
          </H4>
          <div>
            <RoleBadges labels={account.roleLabels} />
          </div>
          {profile.data.actions?.includes('openAllPeople') && onOpenAllPeople && (
            <div>
              <Button size="s" view="secondary" text={teamUi.allPeople} onClick={onOpenAllPeople} />
            </div>
          )}
        </section>
        {integration && (
          <section className="uo-card">
            <H4 role="heading" aria-level={2}>
              {integration.title}
            </H4>
            {integration.status && <BodyS>{integration.status}</BodyS>}
            {integration.serviceHome && (
              <p className="uo-code">
                {ui.salutHomePrefix}
                {integration.serviceHome}
              </p>
            )}
            <BodyS className="uo-muted">{ui.salutTokens}</BodyS>
          </section>
        )}
      </div>
      {clientContact && (
        <ContactCard
          api={api}
          identity={identity}
          account={account}
          contact={clientContact}
          revision={profile.data.revision}
          onSaved={profile.reload}
        />
      )}
    </div>
  );
}

function TextInput({ label, help, value, onChange, maxLength, placeholder, type = 'text' }) {
  return (
    <Field label={label} help={help}>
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

function ContactCard({ api, identity, account, contact, revision, onSaved }) {
  const [draft, setDraft] = useState(contact);
  const [error, setError] = useState(null);
  const notify = useCabinetNotify();
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(contact), [contact]);
  const set = (key) => (value) => {
    setDraft((d) => ({ ...d, [key]: value }));
  };
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.updateClientContact({ ...identity, ...draft, expectedRevision: revision });
      notify(messages.contactSaved);
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const has = Boolean(draft.phone.trim() || draft.email.trim());
  return (
    <section className="uo-card uo-contact">
      <H4 role="heading" aria-level={2}>
        {ui.contactTitle}
      </H4>
      <BodyS className="uo-muted">{ui.contactIntro}</BodyS>
      <div className="uo-fields">
        <TextInput
          label={ui.contactName}
          help={ui.contactNameHelp}
          value={draft.name}
          maxLength={80}
          placeholder={account.displayName}
          onChange={set('name')}
        />
        <TextInput
          label={ui.contactPhone}
          type="tel"
          value={draft.phone}
          maxLength={30}
          placeholder={ui.contactPhonePlaceholder}
          onChange={set('phone')}
        />
        <TextInput
          label={ui.contactEmail}
          type="email"
          value={draft.email}
          maxLength={120}
          placeholder={ui.contactEmailPlaceholder}
          onChange={set('email')}
        />
        <TextInput
          label={ui.contactHours}
          value={draft.hours}
          maxLength={80}
          placeholder={ui.contactHoursPlaceholder}
          onChange={set('hours')}
        />
      </div>
      <div className="uo-actions">
        <Button size="s" view="accent" text={ui.contactSave} disabled={busy} onClick={save} />
      </div>
      <ErrorNote error={error} />
      <h3 className="uo-subtitle">{ui.contactPreview}</h3>
      <div className="uo-resident-contact">
        {has ? (
          <>
            <b>{ui.previewHead}</b>
            <p>{draft.name.trim() || account.displayName}</p>
            {draft.phone.trim() && (
              <p>
                Телефон:{' '}
                <a href={`tel:${draft.phone.replace(/[^\d+]/g, '')}`}>{draft.phone.trim()}</a>
              </p>
            )}
            {draft.email.trim() && (
              <p>
                E-mail: <a href={`mailto:${draft.email.trim()}`}>{draft.email.trim()}</a>
              </p>
            )}
            {draft.hours.trim() && <p className="uo-muted">{draft.hours.trim()}</p>}
          </>
        ) : (
          <>
            <b>{ui.previewEmptyHead}</b>
            <p>{ui.previewEmpty}</p>
          </>
        )}
      </div>
    </section>
  );
}
