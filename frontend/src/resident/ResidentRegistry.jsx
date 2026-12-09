import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, H4, Modal, Note } from '@salutejs/sdds-serv';
import { BADGE_VIEWS, InvitationDialog } from './InvitationDialog.jsx';
import './invitation.css';
import { createLatestLoader } from './latest-loader.mjs';

const SKIP = Symbol('resident-overview-disabled');
import { INVITATION_FILTERS, invitationMatches, residentSearchText } from './registry-search.mjs';

// Приглашения жителя в списке квартир застройщика (apartmentTable, invitationCell,
// responsibleCell, inviteRowButton, openTakeSelected, openAssignResponsible прототипа).
// Все решения принимает API ЛК: getInvitationOverview отдаёт статус, блокировку, ответственного
// и разрешённые действия. Команды идут с ревизией. objectId подставляется из сессии кабинета,
// role и actorId клиент не передаёт.

export const RESIDENT_STAFF_ROLES = Object.freeze(['manager', 'dev']);
const REFRESH_MS = 30000;
const OPERATIONS = [
  'getInvitationOverview',
  'getApartmentInvitation',
  'issueApartmentInvitation',
  'revokeApartmentInvitation',
  'takeResponsibleApartments',
  'assignResponsibleManager',
];

export function bindResidentApi(api, objectId) {
  return Object.freeze(
    Object.fromEntries(
      OPERATIONS.map((name) => [name, (input = {}) => api[name]({ ...input, objectId })]),
    ),
  );
}

const NONE = '__none';
const ALL = 'all';
const MINE = 'mine';

export function responsibleMatches(view, filter) {
  if (!filter || filter === ALL) return true;
  if (!view) return false;
  if (filter === NONE) return !view.responsible;
  if (filter === MINE) return Boolean(view.responsible?.isMe);
  return view.responsible?.id === filter;
}

function ResponsibleCell({ view }) {
  if (!view?.responsible) return <span className="invite-muted">Не назначен</span>;
  return (
    <div className="invite-responsible">
      {view.responsible.name}
      {view.responsible.isMe && <span className="invite-muted"> (это вы)</span>}
      {!view.responsible.hasContacts && (
        <div>
          <Badge text="нет контактов" view="warning" appearance="transparent" size="xs" />
        </div>
      )}
    </div>
  );
}

function SmallModal({ id, title, children, footer, onClose }) {
  return (
    <Modal
      id={id}
      opened
      withBlur
      closeOnEsc
      closeOnOverlayClick={false}
      onClose={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${id}-title`}
    >
      <div className="invite-modal invite-modal-small">
        <H4 id={`${id}-title`} role="heading" aria-level={2}>
          {title}
        </H4>
        <div className="invite-modal-body">{children}</div>
        <div className="invite-modal-footer">{footer}</div>
      </div>
    </Modal>
  );
}

function TakeDialog({ rows, contactsMissing, busy, onCommit, onClose }) {
  const free = rows.filter((view) => !view.responsible).length;
  const mine = rows.filter((view) => view.responsible?.isMe).length;
  const other = rows.length - free - mine;
  return (
    <SmallModal
      id="resident-take"
      title="Взять квартиры себе"
      onClose={onClose}
      footer={
        <>
          <Button view="secondary" text="Закрыть" disabled={busy} onClick={onClose} />
          {free > 0 && (
            <Button view="secondary" text="Взять себе" disabled={busy} onClick={onCommit} />
          )}
        </>
      }
    >
      <p>
        Будет закреплено за вами: <b>{free}</b>.
      </p>
      {mine > 0 && <p className="invite-muted">Уже за вами: {mine}.</p>}
      {other > 0 && (
        <p className="invite-notice warn">
          Пропущено — у {other} квартир уже есть другой ответственный. Сменить его может РП
          застройщика.
        </p>
      )}
      {contactsMissing && (
        <p className="invite-notice warn">
          В вашем профиле не заполнены контакты для жителей. Заполните их, иначе житель не увидит,
          как с вами связаться.
        </p>
      )}
    </SmallModal>
  );
}

function AssignDialog({ rows, managers, busy, onCommit, onClose }) {
  const [value, setValue] = useState(managers[0]?.id ?? NONE);
  const withResp = rows.filter((view) => view.responsible).length;
  return (
    <SmallModal
      id="resident-assign"
      title="Назначить ответственного менеджера"
      onClose={onClose}
      footer={
        <>
          <Button view="secondary" text="Закрыть" disabled={busy} onClick={onClose} />
          <Button
            view="accent"
            text="Назначить"
            disabled={busy}
            onClick={() => onCommit(value === NONE ? null : value)}
          />
        </>
      }
    >
      <p>
        Выбрано квартир: <b>{rows.length}</b>
        {withResp > 0 && ` (у ${withResp} уже есть ответственный — он будет заменён)`}.
      </p>
      <label className="invite-select">
        Ответственный менеджер
        <select value={value} onChange={(e) => setValue(e.target.value)}>
          {managers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
              {m.hasContacts ? '' : ' — нет контактов для жителей'}
            </option>
          ))}
          <option value={NONE}>Снять ответственного</option>
        </select>
      </label>
      <p className="invite-muted">
        Приглашениями квартиры управляет только ответственный менеджер. Уже выданные ссылки
        продолжают действовать; жители увидят контакты нового ответственного. Менеджер без контактов
        в профиле виден жителям без телефона и e-mail — попросите его заполнить профиль.
      </p>
    </SmallModal>
  );
}

// Возвращает null для ролей вне застройщика: реестр интегратора не меняется.
export function useResidentRegistry({ api, workspace }) {
  const role = workspace?.role;
  const enabled = RESIDENT_STAFF_ROLES.includes(role);
  const objectId = workspace?.selectedObjectId;
  const scoped = useMemo(() => bindResidentApi(api, objectId), [api, objectId]);
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [open, setOpen] = useState(null);
  const [batch, setBatch] = useState(null);
  const [busy, setBusy] = useState(false);
  const [resp, setResp] = useState(ALL);
  const [inviteFilter, setInviteFilter] = useState(ALL);
  const lock = useRef(false);
  const dialogOpen = Boolean(open || batch);

  // Последний запрос побеждает: задержавшийся опрос не откатывает обзор после reload.
  const load = useMemo(
    () =>
      createLatestLoader(async () => (enabled ? scoped.getInvitationOverview() : SKIP), {
        apply: (next) => {
          if (next === SKIP) return;
          setOverview(next);
          setError('');
        },
        fail: (e) => setError(e?.message || 'Не удалось загрузить приглашения'),
      }),
    [enabled, scoped],
  );
  useEffect(() => {
    load();
    return load.stop;
  }, [load]);
  // Как в прототипе: раз в 30 с, пока не открыт диалог; в демо — и по событию storage
  // (житель в другом окне подтвердил адрес, отказался или получил дом).
  useEffect(() => {
    if (!enabled || dialogOpen) return undefined;
    window.addEventListener('storage', load);
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      window.removeEventListener('storage', load);
      clearInterval(timer);
    };
  }, [enabled, dialogOpen, load]);

  const byRow = useMemo(
    () => new Map((overview?.rows || []).map((view) => [view.rowId, view])),
    [overview],
  );

  async function run(fn, done) {
    if (lock.current || !overview) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await fn(overview.revision);
      setNotice(done(result));
      batch?.onDone?.();
      setBatch(null);
    } catch (e) {
      setNotice(e?.message || 'Команда не выполнена');
    } finally {
      lock.current = false;
      setBusy(false);
      load();
    }
  }

  const takeOne = (rowId) =>
    run(
      (expectedRevision) => scoped.takeResponsibleApartments({ rowIds: [rowId], expectedRevision }),
      (r) =>
        r.changedIds.length
          ? `Квартира закреплена за вами${r.contactsMissing ? '. Заполните контакты в профиле' : ''}`
          : 'Квартира уже закреплена',
    );

  if (!enabled) return null;

  const filterRows = (rows) =>
    rows.filter(
      (a) =>
        responsibleMatches(byRow.get(a.id), resp) &&
        invitationMatches(byRow.get(a.id), inviteFilter),
    );
  // Дополнение текста поиска реестра: только статус приглашения и имя ответственного.
  const searchText = (a) => residentSearchText(byRow.get(a.id));

  // responsibleStrip прототипа для карточки квартиры. На полученной квартире (архив) не
  // показывается: там только замороженный «Ответственный при передаче» из архива.
  function strip(a) {
    const view = byRow.get(a?.id);
    if (!view || a.resident || view.handoff === 'archive') return null;
    return (
      <div className="invite-strip" role="group" aria-label="Ответственный менеджер">
        <div className="invite-strip-text">
          <b>Ответственный менеджер:</b> <ResponsibleCell view={view} />
        </div>
        <div className="invite-strip-actions">
          {view.canTake && (
            <Button
              size="s"
              view="secondary"
              text="Взять себе"
              disabled={busy}
              onClick={() => takeOne(view.rowId)}
            />
          )}
          {view.canAssign && (
            <Button
              size="s"
              view="secondary"
              text={view.responsible ? 'Сменить ответственного' : 'Назначить ответственного'}
              disabled={busy}
              onClick={() => setBatch({ kind: 'assign', rows: [view] })}
            />
          )}
        </div>
      </div>
    );
  }

  const columns = [
    {
      id: 'residentInvitation',
      label: 'Приглашение',
      renderCell: (_, a) => {
        const view = byRow.get(a.id);
        return view ? (
          <Badge
            text={view.status.label}
            view={BADGE_VIEWS[view.status.color]}
            appearance="transparent"
            size="s"
            data-status={view.status.key}
          />
        ) : (
          <span className="invite-muted">—</span>
        );
      },
    },
    {
      id: 'residentResponsible',
      label: 'Ответственный',
      renderCell: (_, a) => <ResponsibleCell view={byRow.get(a.id)} />,
    },
  ];

  function rowActions(a) {
    const view = byRow.get(a.id);
    if (!view) return null;
    return (
      <span className="invite-row-actions">
        {view.canTake && (
          <Button
            size="s"
            view="secondary"
            stretching="filled"
            text="Взять себе"
            disabled={busy}
            aria-label={`Взять себе квартиру ${view.number}`}
            onClick={() => takeOne(view.rowId)}
          />
        )}
        {view.invitation ? (
          <Button
            size="s"
            view="secondary"
            stretching="filled"
            text="Приглашение"
            aria-label={`Приглашение квартиры ${view.number}`}
            onClick={() => setOpen(view.rowId)}
          />
        ) : (
          <span title={view.blocker?.message}>
            <Button
              size="s"
              view="secondary"
              stretching="filled"
              text="Пригласить"
              aria-label={`Пригласить в квартиру ${view.number}`}
              disabled={Boolean(view.blocker)}
              onClick={() => setOpen(view.rowId)}
            />
          </span>
        )}
      </span>
    );
  }

  // onDone снимает выбор в реестре после успешной команды (selection.clear() прототипа).
  function batchButtons(selected, onDone) {
    const rows = selected.map((id) => byRow.get(id)).filter(Boolean);
    if (!rows.length) return null;
    return role === 'dev' ? (
      <Button
        view="secondary"
        text="Назначить ответственного"
        onClick={() => setBatch({ kind: 'assign', rows, onDone })}
      />
    ) : (
      <Button
        view="secondary"
        text="Взять себе"
        onClick={() => setBatch({ kind: 'take', rows, onDone })}
      />
    );
  }

  const managers = overview?.managers || [];
  const filterControls = (
    <div className="invite-resp-filter">
      <label className="invite-select">
        <span className="field-label">Статус приглашения</span>
        <select
          aria-label="Статус приглашения"
          value={inviteFilter}
          onChange={(e) => setInviteFilter(e.target.value)}
        >
          {INVITATION_FILTERS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="invite-select">
        <span className="field-label">Ответственный менеджер</span>
        <select
          aria-label="Ответственный менеджер"
          value={resp}
          onChange={(e) => setResp(e.target.value)}
        >
          <option value={ALL}>Все ответственные</option>
          <option value={NONE}>Не назначен</option>
          {role === 'manager' && <option value={MINE}>Мои квартиры</option>}
          {[...managers]
            .sort((x, y) => x.name.localeCompare(y.name, 'ru'))
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
        </select>
      </label>
    </div>
  );

  const elements = (
    <>
      {error && (
        <div className="feedback">
          <Note role="alert" text={error} view="negative" size="s" />
        </div>
      )}
      {notice && (
        <div className="feedback">
          <Note role="status" text={notice} view="positive" size="s" />
        </div>
      )}
      {open && (
        <InvitationDialog
          // Новый экземпляр на каждую пару сотрудник × квартира: состояние прежней карточки
          // (в т. ч. share) не переносится; сотрудника/объект дополнительно ремонтирует routeKey.
          key={JSON.stringify([workspace?.account?.id, objectId, open])}
          api={scoped}
          rowId={open}
          latest={
            byRow.has(open)
              ? { revision: overview?.revision, responsible: byRow.get(open).responsible }
              : null
          }
          notify={setNotice}
          onChanged={load}
          onClose={() => {
            setOpen(null);
            load();
          }}
        />
      )}
      {batch?.kind === 'take' && (
        <TakeDialog
          rows={batch.rows}
          contactsMissing={overview?.myContactsMissing}
          busy={busy}
          onClose={() => setBatch(null)}
          onCommit={() =>
            run(
              (expectedRevision) =>
                scoped.takeResponsibleApartments({
                  rowIds: batch.rows.map((view) => view.rowId),
                  expectedRevision,
                }),
              (r) =>
                r.changedIds.length
                  ? `За вами закреплено квартир: ${r.changedIds.length}`
                  : 'Нет свободных квартир',
            )
          }
        />
      )}
      {batch?.kind === 'assign' && (
        <AssignDialog
          rows={batch.rows}
          managers={managers}
          busy={busy}
          onClose={() => setBatch(null)}
          onCommit={(managerId) =>
            run(
              (expectedRevision) =>
                scoped.assignResponsibleManager({
                  rowIds: batch.rows.map((view) => view.rowId),
                  managerId,
                  expectedRevision,
                }),
              (r) =>
                r.changedIds.length
                  ? `Готово: изменено квартир — ${r.changedIds.length}`
                  : 'Изменений нет',
            )
          }
        />
      )}
    </>
  );

  return {
    enabled,
    overview,
    byRow,
    columns,
    rowActions,
    batchButtons,
    filterRows,
    searchText,
    strip,
    filterActive: resp !== ALL || inviteFilter !== ALL,
    resetFilters: () => {
      setResp(ALL);
      setInviteFilter(ALL);
    },
    mineFilter: role === 'manager' && (
      <Button
        view="secondary"
        size="s"
        text="Только мои"
        aria-pressed={resp === MINE}
        onClick={() => setResp(resp === MINE ? ALL : MINE)}
      />
    ),
    filterControls,
    elements,
    reload: load,
  };
}
