// Страница «Пользователи» (UC-01). Эталон – прототип v8.12: users(), viewAccountRoles, revokeOne.
// Список, счётчики и разрешённые действия приходят из listObjectTeam; страница их не вычисляет.
import { CabinetTable } from '../CabinetData.jsx';
import React, { useRef, useState } from 'react';
import { Button, Select, TextField } from '@salutejs/sdds-serv';
import {
  Dialog,
  EmptyState,
  ErrorNote,
  Heading,
  Loading,
  RoleBadges,
  useApiQuery,
} from './common.jsx';
import { TeamEditorDialog } from './TeamEditorDialog.jsx';
import { teamUi } from './team-texts.mjs';
import { ui } from './texts.mjs';
import './users-object.css';

// SDDS Select не показывает пустое значение; '' в контракте = «Все роли».
const ALL_ROLES = '__all__';

/**
 * @param {{
 *   api: { listObjectTeam: Function, getAccountRoles: Function, revokeObjectAccess: Function },
 *   identity: { role?: string, actorId?: string }, // в демо – выбранный вход; в HTTP – {}
 *   objectId: string,
 *   onChanged?: (result) => void, // после успешной команды (оболочка обновляет getWorkspace)
 *   onOpenAllPeople?: () => void, // переход оболочки на «Все сотрудники»
 * }} props
 */
export function UsersPage({ api, identity = {}, objectId, onChanged, onOpenAllPeople, onRefresh }) {
  const [q, setQ] = useState('');
  const [filterRole, setFilterRole] = useState('');
  const [dialog, setDialog] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const opener = useRef(null);
  const team = useApiQuery(
    () => api.listObjectTeam({ ...identity, objectId, q, filterRole }),
    [api, identity.role, identity.actorId, objectId, q, filterRole],
  );

  if (team.error && !team.data)
    return team.error.code === 'FORBIDDEN' ? (
      <EmptyState title="Нет доступа" hint={team.error.message} />
    ) : (
      <ErrorNote error={team.error} />
    );
  if (!team.data) return <Loading />;
  const data = team.data;

  function close() {
    setDialog(null);
    setError(null);
    opener.current?.focus();
  }

  async function openRoles(person, target) {
    opener.current = target;
    setError(null);
    try {
      const roles = await api.getAccountRoles({ ...identity, objectId, personId: person.id });
      setDialog({ kind: 'roles', roles });
    } catch (e) {
      setError(e);
    }
  }

  async function revoke(person) {
    setBusy(true);
    setError(null);
    try {
      const result = await api.revokeObjectAccess({
        ...identity,
        objectId,
        personId: person.id,
        expectedRevision: data.revision,
      });
      setDialog(null);
      team.reload();
      onChanged?.(result);
    } catch (e) {
      setError(e);
      if (e.code === 'CONFLICT' || e.code === 'FORBIDDEN') team.reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="uo-page" aria-busy={team.loading || busy}>
      <Heading
        onRefresh={onRefresh}
        title={ui.usersTitle}
        subtitle={data.summary}
        actions={
          <>
            {data.actions.includes('openTeamEditor') && (
              <Button
                size="xs"
                view="accent"
                className="uo-team-editor"
                text={teamUi.teamEditor}
                onClick={(e) => {
                  opener.current = e.currentTarget;
                  setError(null);
                  setDialog({ kind: 'team' });
                }}
              />
            )}
            {data.actions.includes('openAllPeople') && onOpenAllPeople && (
              <Button view="secondary" text={teamUi.allPeople} onClick={onOpenAllPeople} />
            )}
          </>
        }
      />
      <div className="uo-toolbar">
        <TextField
          aria-label={ui.searchLabel}
          placeholder={ui.searchPlaceholder}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Select
          aria-label={ui.roleFilterLabel}
          items={data.roleFilterOptions.map((o) => ({ value: o.id || ALL_ROLES, label: o.label }))}
          value={filterRole || ALL_ROLES}
          onChange={(...args) => {
            const next = args.find((item) => typeof item === 'string');
            if (next !== undefined) setFilterRole(next === ALL_ROLES ? '' : next);
          }}
        />
      </div>
      {!dialog && <ErrorNote error={error} />}
      <div className="uo-table-wrap">
        <>
          <CabinetTable
            className="uo-users-table"
            label={data.title}
            data={data.items}
            columns={[
              {
                id: 'name',
                label: ui.columns[0],
                renderCell: (_, p) => (
                  <>
                    {p.name}
                    <br />
                    <small className="uo-muted">{p.email}</small>
                  </>
                ),
              },
              {
                id: 'roleLabels',
                label: ui.columns[1],
                renderCell: (_, p) => (
                  <>
                    <RoleBadges labels={p.roleLabels} />
                  </>
                ),
              },
              {
                id: 'actions',
                label: ui.columns[2],
                renderCell: (_, p) => (
                  <>
                    <div className="uo-actions uo-row-actions">
                      {p.actions.includes('viewAccountRoles') && (
                        <Button
                          size="xxs"
                          view="secondary"
                          text={ui.viewAccountRoles}
                          onClick={(e) => openRoles(p, e.currentTarget)}
                        />
                      )}
                      {p.actions.includes('revokeObjectAccess') && (
                        <Button
                          size="xxs"
                          view="clear"
                          className="uo-remove-access"
                          text={ui.revoke}
                          onClick={(e) => {
                            opener.current = e.currentTarget;
                            setError(null);
                            setDialog({ kind: 'revoke', person: p });
                          }}
                        />
                      )}
                    </div>
                  </>
                ),
              },
            ]}
          />
          {!data.items.length && <p className="uo-muted">{ui.tableEmpty}</p>}
        </>
      </div>
      {dialog?.kind === 'team' && (
        <TeamEditorDialog
          api={api}
          identity={identity}
          objectId={objectId}
          onClose={close}
          onApplied={(result) => {
            setDialog(null);
            team.reload();
            onChanged?.(result);
          }}
        />
      )}
      {dialog?.kind === 'roles' && <AccountRolesDialog roles={dialog.roles} onClose={close} />}
      {dialog?.kind === 'revoke' && (
        <Dialog
          id="uo-revoke"
          title={ui.revokeTitle}
          onClose={close}
          confirm={{
            label: ui.revokeConfirm,
            disabled: busy,
            onClick: () => revoke(dialog.person),
          }}
        >
          <p>
            {dialog.person.name} · {data.objectName}
          </p>
          <p>{ui.revokeHint}</p>
          <ErrorNote error={error} />
        </Dialog>
      )}
    </div>
  );
}

export function AccountRolesDialog({ roles, onClose }) {
  const { person, objects } = roles;
  return (
    <Dialog id="uo-account-roles" title={`Роли аккаунта · ${person.name}`} onClose={onClose}>
      <p>{person.email}</p>
      <p>
        <RoleBadges labels={[ui.readOnly]} />
      </p>
      <h3 className="uo-subtitle">{ui.globalRoles}</h3>
      <p>
        <RoleBadges labels={person.roleLabels} />
      </p>
      <p className="uo-muted">{ui.globalRolesHint}</p>
      <h3 className="uo-subtitle">{ui.accountObjects}</h3>
      <p>
        {objects.length
          ? objects.map((name, i) => (
              <React.Fragment key={name}>
                {i > 0 && <br />}
                {name}
              </React.Fragment>
            ))
          : ui.accountObjectsEmpty}
      </p>
    </Dialog>
  );
}
