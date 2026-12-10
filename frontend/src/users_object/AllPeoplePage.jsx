// Страница «Все сотрудники» (прототип v8.12: allpeople, visibleRoster, rosterPick, employeeObjects).
// Список, фильтры и разрешённые действия – из listEmployees; страница права не вычисляет.
import { CabinetDisclosure, CabinetTable } from '../CabinetData.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, TextField } from '@salutejs/sdds-serv';
import {
  EmptyState,
  ErrorNote,
  FilterSelect,
  Heading,
  Loading,
  RoleBadges,
  useApiQuery,
} from './common.jsx';
import {
  DeactivateDialog,
  EmployeeAccessDialog,
  EmployeeFormDialog,
  RestoreDialog,
  RosterObjectsDialog,
} from './EmployeeDialogs.jsx';
import { AccountRolesDialog } from './UsersPage.jsx';
import { teamUi } from './team-texts.mjs';
import { ui } from './texts.mjs';
import './users-object.css';

function EmployeeObjects({ item }) {
  if (item.allObjects) return <span className="uo-muted">{teamUi.allObjects}</span>;
  if (!item.objects.length) return <span className="uo-muted">{teamUi.noObjects}</span>;
  return (
    <div className="uo-object-chips">
      <RoleBadges labels={item.objects.slice(0, 2)} />
      {item.objects.length > 2 && (
        <CabinetDisclosure
          title={
            <>
              {teamUi.more}
              {item.objects.length - 2}
            </>
          }
        >
          {item.objects.slice(2).map((name) => (
            <div key={name}>{name}</div>
          ))}
        </CabinetDisclosure>
      )}
    </div>
  );
}

/**
 * @param {{
 *   api: object, identity: { role?: string, actorId?: string }, objectId: string,
 * }} props
 */
export function AllPeoplePage({ api, identity = {}, objectId, onRefresh }) {
  const [q, setQ] = useState('');
  const [filterRole, setFilterRole] = useState('');
  const [state, setState] = useState('active');
  const [selection, setSelection] = useState([]);
  const [dialog, setDialog] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const opener = useRef(null);
  const roster = useApiQuery(
    () => api.listEmployees({ ...identity, objectId, q, filterRole, state }),
    [api, identity.role, identity.actorId, objectId, q, filterRole, state],
  );
  // Выбор сохраняется между фильтрами; недоступные после обновления – снимаются.
  useEffect(() => {
    if (!roster.data) return;
    const allowed = new Set(roster.data.items.filter((p) => p.selectable).map((p) => p.id));
    if (state === 'active' && !q && !filterRole)
      setSelection((list) => list.filter((id) => allowed.has(id)));
  }, [roster.data, state, q, filterRole]);

  if (roster.error && !roster.data)
    return roster.error.code === 'FORBIDDEN' ? (
      <EmptyState title="Нет доступа" hint={roster.error.message} />
    ) : (
      <ErrorNote error={roster.error} />
    );
  if (!roster.data) return <Loading />;
  const data = roster.data;
  const shown = data.items.filter((p) => p.selectable).map((p) => p.id);

  function open(kind, payload, target) {
    opener.current = target || null;
    setError(null);
    setDialog({ kind, ...payload });
  }
  function close() {
    setDialog(null);
    setError(null);
    opener.current?.focus?.();
  }
  function done({ clear = false } = {}) {
    setDialog(null);
    setError(null);
    if (clear) setSelection([]);
    // Как в прототипе: реестр перерисовывается без всплывающего сообщения и без сброса фильтров;
    // оболочку не дёргаем – её onChanged перемонтирует страницу и пишет «Данные объекта сохранены».
    roster.reload();
  }
  async function run(call, options) {
    setBusy(true);
    setError(null);
    try {
      await call();
      done(options);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  async function openRoles(person, target) {
    try {
      const roles = await api.getAccountRoles({ ...identity, objectId, personId: person.id });
      open('roles', { roles }, target);
    } catch (e) {
      setError(e);
    }
  }
  // Актуальность выбора проверяет сервер: «Состав выбранных сотрудников изменился».
  const openRoster = (target) => open('roster', {}, target);
  const command = { ...identity, objectId, expectedRevision: data.revision };

  return (
    <div className="uo-page" aria-busy={roster.loading || busy}>
      <Heading
        onRefresh={onRefresh}
        title={data.title}
        subtitle={data.subtitle}
        actions={
          data.actions.includes('createEmployee') && (
            <Button
              size="s"
              view="accent"
              text={teamUi.createEmployee}
              onClick={(e) => open('create', {}, e.currentTarget)}
            />
          )
        }
      />
      <div className="uo-toolbar">
        <TextField
          aria-label={teamUi.rosterSearch}
          placeholder={ui.searchPlaceholder}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <FilterSelect
          label={ui.roleFilterLabel}
          options={data.roleFilterOptions}
          value={filterRole}
          onChange={setFilterRole}
        />
        <FilterSelect
          label={teamUi.stateFilter}
          options={data.stateOptions}
          value={state}
          onChange={setState}
        />
      </div>
      {selection.length > 0 && (
        <div className="uo-batchbar" role="region" aria-label="Выбранные сотрудники">
          <span>
            {teamUi.selected}
            {selection.length}
          </span>
          <Button
            view="secondary"
            size="s"
            text={teamUi.addToObjects}
            onClick={(e) => openRoster(e.currentTarget)}
          />
          <Button
            view="clear"
            size="s"
            text={teamUi.clearSelection}
            onClick={() => setSelection([])}
          />
        </div>
      )}
      {!dialog && <ErrorNote error={error} />}
      <div className="uo-table-wrap">
        <>
          <CabinetTable
            label={data.title}
            data={data.items}
            columns={[
              {
                id: 'pick',
                label: () => (
                  <Checkbox
                    aria-label={teamUi.pickShown}
                    checked={shown.length > 0 && shown.every((id) => selection.includes(id))}
                    disabled={!shown.length}
                    onChange={(e) =>
                      setSelection((list) =>
                        e.target.checked
                          ? [...new Set([...list, ...shown])]
                          : list.filter((id) => !shown.includes(id)),
                      )
                    }
                  />
                ),
                width: 48,
                renderCell: (_, p) => (
                  <>
                    <Checkbox
                      aria-label={`${teamUi.pickOne}${p.name}`}
                      checked={selection.includes(p.id)}
                      disabled={!p.selectable}
                      onChange={(e) =>
                        setSelection((list) =>
                          e.target.checked ? [...list, p.id] : list.filter((id) => id !== p.id),
                        )
                      }
                    />
                  </>
                ),
              },
              {
                id: 'name',
                label: teamUi.rosterColumns[0],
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
                label: teamUi.rosterColumns[1],
                renderCell: (_, p) => (
                  <>
                    <RoleBadges labels={p.roleLabels} />
                  </>
                ),
              },
              {
                id: 'objects',
                label: teamUi.rosterColumns[2],
                renderCell: (_, p) => (
                  <>
                    <EmployeeObjects item={p} />
                  </>
                ),
              },
              {
                id: 'active',
                label: teamUi.rosterColumns[3],
                renderCell: (_, p) => (
                  <>
                    <span className={`uo-badge ${p.active ? 'uo-badge-green' : ''}`}>
                      {p.active ? teamUi.active : teamUi.inactive}
                    </span>
                  </>
                ),
              },
              {
                id: 'actions',
                label: teamUi.rosterColumns[4],
                renderCell: (_, p) => (
                  <>
                    <div className="uo-actions">
                      {p.actions.includes('editEmployee') && (
                        <Button
                          size="s"
                          view="secondary"
                          text={teamUi.edit}
                          onClick={(e) => open('edit', { person: p }, e.currentTarget)}
                        />
                      )}
                      {p.actions.includes('viewAccountRoles') && (
                        <Button
                          size="s"
                          view="secondary"
                          text={ui.viewAccountRoles}
                          onClick={(e) => openRoles(p, e.currentTarget)}
                        />
                      )}
                      {p.actions.includes('editEmployeeAccess') && (
                        <Button
                          size="s"
                          view="secondary"
                          text={teamUi.objectAccess}
                          onClick={(e) => open('access', { person: p }, e.currentTarget)}
                        />
                      )}
                      {p.actions.includes('deactivateEmployee') && (
                        <Button
                          size="s"
                          view="critical"
                          text={teamUi.deactivate}
                          onClick={(e) => open('deactivate', { person: p }, e.currentTarget)}
                        />
                      )}
                      {p.actions.includes('restoreEmployee') && (
                        <Button
                          size="s"
                          view="secondary"
                          text={teamUi.restore}
                          onClick={(e) => open('restore', { person: p }, e.currentTarget)}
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
      <p className="uo-muted">{teamUi.rosterNote}</p>

      {dialog?.kind === 'roles' && <AccountRolesDialog roles={dialog.roles} onClose={close} />}
      {(dialog?.kind === 'create' || dialog?.kind === 'edit') && (
        <EmployeeFormDialog
          api={api}
          identity={identity}
          objectId={objectId}
          personId={dialog.person?.id}
          onClose={close}
          onSaved={() => {
            if (dialog.kind === 'create') {
              setQ('');
              setFilterRole('');
              setState('active');
            }
            done();
          }}
        />
      )}
      {dialog?.kind === 'access' && (
        <EmployeeAccessDialog
          api={api}
          identity={identity}
          objectId={objectId}
          personId={dialog.person.id}
          onClose={close}
          onSaved={() => done()}
        />
      )}
      {dialog?.kind === 'deactivate' && (
        <DeactivateDialog
          person={dialog.person}
          busy={busy}
          error={error}
          onClose={close}
          onConfirm={() =>
            run(() => api.deactivateEmployee({ ...command, personId: dialog.person.id }))
          }
        />
      )}
      {dialog?.kind === 'restore' && (
        <RestoreDialog
          person={dialog.person}
          objectOptions={data.objectOptions}
          objectId={objectId}
          busy={busy}
          error={error}
          onClose={close}
          onConfirm={(objectIds) =>
            run(() =>
              api.restoreEmployee({
                ...command,
                personId: dialog.person.id,
                accessObjectIds: objectIds,
              }),
            )
          }
        />
      )}
      {dialog?.kind === 'roster' && (
        <RosterObjectsDialog
          count={selection.length}
          objectOptions={data.objectOptions}
          busy={busy}
          error={error}
          onClose={close}
          onConfirm={(objectIds) =>
            run(
              () =>
                api.grantObjectAccess({
                  ...command,
                  personIds: selection,
                  accessObjectIds: objectIds,
                }),
              {
                clear: true,
              },
            )
          }
        />
      )}
    </div>
  );
}
