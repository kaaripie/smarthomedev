// «Состав команды» (прототип v8.12: openTeamEditor, renderTeamEditor, teamPick, teamPickShown,
// reviewTeamChanges, commitTeamChanges). Черновик живёт только в окне; сервер выдаёт пул с
// отпечатками и применяет изменения целиком либо отклоняет все (CONFLICT teamChanged).
import { CabinetTable } from '../CabinetData.jsx';
import React, { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Checkbox, TextField } from '@salutejs/sdds-serv';
import { Dialog, ErrorNote, FilterSelect, Loading, RoleBadges } from './common.jsx';
import { EmployeeFormDialog } from './EmployeeDialogs.jsx';
import { teamSummary, teamUi } from './team-texts.mjs';
import { ui } from './texts.mjs';

const matches = (p, q, role) =>
  (!role || p.roles.includes(role)) &&
  (!q ||
    `${p.name} ${p.email}`
      .toLocaleLowerCase('ru-RU')
      .includes(q.trim().toLocaleLowerCase('ru-RU')));

export function TeamEditorDialog({ api, identity = {}, objectId, onApplied, onClose }) {
  // base – снимок пула на момент открытия (как teamDraft.base); новые сотрудники дописываются.
  const [base, setBase] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [changes, setChanges] = useState({});
  const [filters, setFilters] = useState({ q: '', role: '', participation: 'all' });
  const [step, setStep] = useState('edit');
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  // merge=false – новый черновик; merge=true – дописать новых, сохранив отпечатки прежних.
  const load = useCallback(
    async (merge) => {
      try {
        const draft = await api.getTeamDraft({ ...identity, objectId });
        setBase((current) => {
          if (!merge || !current) return draft;
          const known = new Set(current.items.map((p) => p.id));
          return {
            ...current,
            items: [...current.items, ...draft.items.filter((p) => !known.has(p.id))],
          };
        });
      } catch (e) {
        setLoadError(e);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, identity.actorId, identity.role, objectId],
  );
  useEffect(() => {
    load(false);
  }, [load]);

  if (!base)
    return (
      <Dialog id="uo-team" title={teamUi.teamEditor} onClose={onClose}>
        {loadError ? <ErrorNote error={loadError} /> : <Loading />}
      </Dialog>
    );

  const chosen = (p) => (Object.hasOwn(changes, p.id) ? changes[p.id] : p.initial);
  const rows = base.items.filter(
    (p) =>
      matches(p, filters.q, filters.role) &&
      (filters.participation === 'all' ||
        (filters.participation === 'in' && chosen(p)) ||
        (filters.participation === 'out' && !chosen(p))),
  );
  const entries = Object.entries(changes);
  const add = entries.filter(([, v]) => v).length;
  const after = base.items.filter(chosen).length;
  const pick = (p, value) =>
    setChanges((current) => {
      const next = { ...current };
      if (value === p.initial) delete next[p.id];
      else next[p.id] = value;
      return next;
    });
  const pickShown = (value) =>
    setChanges((current) => {
      const next = { ...current };
      for (const p of rows.filter((r) => r.editable)) {
        if (value === p.initial) delete next[p.id];
        else next[p.id] = value;
      }
      return next;
    });
  const payload = () => ({
    ...identity,
    objectId,
    changes: entries.map(([personId, include]) => ({
      personId,
      include,
      signature: base.items.find((p) => p.id === personId).signature,
    })),
  });
  // «Обновить список»: новый черновик без выбора (openTeamEditor).
  function restart() {
    setChanges({});
    setFilters({ q: '', role: '', participation: 'all' });
    setPreview(null);
    setError(null);
    setStep('edit');
    load(false);
  }
  function fail(e) {
    if (e.code === 'CONFLICT' && e.details?.reason === 'teamChanged') {
      setError(e);
      setStep('conflict');
    } else setError(e);
  }
  async function review() {
    setBusy(true);
    setError(null);
    try {
      setPreview(await api.previewTeamChanges(payload()));
      setStep('confirm');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function commit() {
    setBusy(true);
    setError(null);
    try {
      onApplied(await api.applyTeamChanges(payload()));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  if (step === 'create')
    return (
      <EmployeeFormDialog
        api={api}
        identity={identity}
        objectId={objectId}
        fromTeam
        onBack={() => setStep('edit')}
        onClose={onClose}
        onSaved={(result) => {
          setFilters((f) => ({ ...f, q: result.employee.name }));
          setStep('edit');
          load(true);
        }}
      />
    );

  if (step === 'conflict')
    return (
      <Dialog
        id="uo-team-conflict"
        title={error?.details?.title || teamUi.teamChangedTitle}
        onClose={onClose}
        confirm={{ label: teamUi.refreshList, onClick: restart }}
      >
        <ErrorNote error={error} />
      </Dialog>
    );

  if (step === 'confirm' && preview)
    return (
      <Dialog
        id="uo-team-confirm"
        title={preview.title}
        onClose={onClose}
        extra={
          <Button
            size="s"
            view="secondary"
            text={teamUi.backToChoice}
            onClick={() => setStep('edit')}
          />
        }
        confirm={{ label: teamUi.apply, disabled: busy, onClick: commit }}
      >
        <div className="uo-table-wrap">
          <CabinetTable
            label={preview.title}
            data={preview.rows}
            columns={[
              { id: 'name', label: teamUi.confirmColumns[0] },
              { id: 'change', label: teamUi.confirmColumns[1] },
            ]}
          />
        </div>
        {preview.activeWork.length > 0 && (
          <p className="uo-notice uo-notice-warn">
            {teamUi.activeWorkPrefix}
            {preview.activeWork.map((w) => `${w.number} · ${w.worker}`).join('; ')}
            {teamUi.activeWorkTail}
          </p>
        )}
        <ErrorNote error={error} />
      </Dialog>
    );

  const editableShown = rows.filter((p) => p.editable);
  return (
    <Dialog
      id="uo-team"
      title={base.title}
      wide
      onClose={onClose}
      confirm={{ label: teamUi.applyChanges, disabled: busy, onClick: review }}
    >
      <div className="uo-toolbar">
        <TextField
          aria-label={teamUi.teamSearch}
          placeholder={ui.searchPlaceholder}
          value={filters.q}
          onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))}
        />
        <FilterSelect
          label={ui.roleFilterLabel}
          options={base.roleFilterOptions}
          value={filters.role}
          onChange={(role) => setFilters((f) => ({ ...f, role }))}
        />
        <FilterSelect
          label={teamUi.participation}
          options={base.participationOptions}
          value={filters.participation}
          onChange={(participation) => setFilters((f) => ({ ...f, participation }))}
        />
      </div>
      <p className="uo-team-summary" role="status">
        {teamSummary(add, entries.length - add, after)}
      </p>
      <div className="uo-table-wrap uo-team-scroll">
        <>
          <CabinetTable
            label={base.title}
            data={rows}
            columns={[
              {
                id: 'pick',
                label: () => (
                  <Checkbox
                    aria-label={teamUi.teamPickShown}
                    checked={editableShown.length > 0 && editableShown.every(chosen)}
                    disabled={!editableShown.length}
                    onChange={(e) => pickShown(e.target.checked)}
                  />
                ),
                width: 48,
                renderCell: (_, p) => (
                  <>
                    <Checkbox
                      aria-label={`${teamUi.teamPickOne}${p.name}`}
                      checked={chosen(p)}
                      disabled={!p.editable}
                      onChange={(e) => pick(p, e.target.checked)}
                    />
                  </>
                ),
              },
              {
                id: 'name',
                label: teamUi.teamColumns[0],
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
                label: teamUi.teamColumns[1],
                renderCell: (_, p) => (
                  <>
                    <RoleBadges labels={p.roleLabels} />
                  </>
                ),
              },
              {
                id: 'participation',
                label: teamUi.teamColumns[2],
                renderCell: (_, p) => (
                  <>
                    <Badge
                      size="m"
                      appearance="transparent"
                      view={chosen(p) ? 'accent' : 'default'}
                      text={chosen(p) ? teamUi.inTeam : teamUi.outTeam}
                    />
                    {!chosen(p) && !p.editable && (
                      <small className="uo-muted uo-block">{teamUi.adminChanges}</small>
                    )}
                  </>
                ),
              },
            ]}
          />
          {!rows.length && <p className="uo-muted">{ui.tableEmpty}</p>}
        </>
      </div>
      <p className="uo-muted">{teamUi.teamNote}</p>
      {base.canCreateEmployee && (
        <Button
          view="clear"
          size="s"
          className="uo-link"
          text={teamUi.teamCreate}
          onClick={() => setStep('create')}
        />
      )}
      <ErrorNote error={error} />
    </Dialog>
  );
}
