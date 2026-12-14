import { CabinetDisclosure } from './CabinetData.jsx';
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import SearchOutline from '@salutejs/sdds-icons/16/SearchOutline';
import {
  Badge,
  BodyS,
  BodyXS,
  Button,
  Table,
  Checkbox,
  H3,
  H4,
  Note,
  TextField,
  PopupProvider,
} from '@salutejs/sdds-serv';
import '@salutejs/sdds-themes/css/sdds_serv__light.css';
import { useRegistry } from './useRegistry.ts';
import { ApartmentPanel } from './ApartmentPanel.jsx';
import { RegistryTabs } from './RegistryTabs.jsx';
import { ApartmentReportButton } from './registry/ApartmentReportButton.jsx';
import { reportAccess } from './registry/report.ts';
import { AddApartmentDialog } from './registry/AddApartmentDialog.jsx';
import { ApartmentImportDialog } from './registry/ApartmentImportDialog.jsx';
import { apartmentMeta, engineerCapable } from './registry/apartment-params.ts';
import { NotificationsProvider } from '@salutejs/sdds-serv';
import { CabinetNotifyScope, useCabinetNotify } from './notify.jsx';
import { notifyFailure } from './notice-channel.ts';
import { Cabinet } from './Cabinet.jsx';
import { registryForWorkspace } from './cabinet-route.ts';
import { RegistrySelect as Pick } from './registry/RegistrySelect.jsx';
import {
  filterRegistryRows,
  familyOptions,
  registryOrder,
  registryService,
  templateCell,
  kitViews,
  templateViews,
  projectionLag,
  templateStates,
  attentionReasons,
} from './registry-view.ts';
import { ErrorBoundary } from './ui/ErrorBoundary.jsx';
import './styles.css';
import './installer-card.css';
import { demoBuild } from './build-mode.ts';
import { parseResidentRoute } from './resident/route.ts';
import { useResidentRegistry } from './resident/ResidentRegistry.jsx';
import {
  DEVELOPER_DEFAULT_TAB,
  DEVELOPER_TABS,
  developerTabMatches,
} from './resident/developer-tabs.ts';

// Публичные страницы жителя загружаются отдельно и не получают сессию сотрудника.
const ResidentApp = lazy(() =>
  import('./resident/ResidentApp.jsx').then((module) => ({ default: module.ResidentApp })),
);
// Эмуляция PWA «Салют» по ссылке получения — только в демо-сборке.
const PwaReceive = demoBuild
  ? lazy(() =>
      import('./resident/demo/PwaReceive.jsx').then((module) => ({ default: module.PwaReceive })),
    )
  : null;

const tabs = {
  work: 'В работе',
  all: 'Все',
  handed: 'Переданы застройщику',
  service: 'Сервис и доработки',
  archive: 'Архив',
};
const items = (dict) => Object.entries(dict).map(([value, label]) => ({ value, label }));
const matches = (a, t) =>
  t === 'all' ||
  (t === 'work' && !a.shipped && !a.resident) ||
  (t === 'handed' && a.shipped && !a.resident) ||
  (t === 'service' && (a.service || a.rework || a.manualReturnActive)) ||
  (t === 'archive' && a.resident);

function RegistrySection({ api, workspace, onTransfer, onSwitchActor, onRefresh, ...detailRoute }) {
  const scoped = useMemo(() => registryForWorkspace(api, workspace), [api, workspace]);
  const model = useRegistry(scoped);
  const service = useMemo(
    () => ({
      api: scoped,
      actorId: workspace.account.id,
      displayName: workspace.account.displayName,
      objectId: workspace.selectedObjectId,
    }),
    [scoped, workspace],
  );
  // Приглашения жителя и ответственный менеджер (manager, dev); для остальных ролей — null.
  const resident = useResidentRegistry({ api, workspace });
  // UC-20 и действия соседнего окна меняют обе проекции; каждая перечитывается своим
  // источником (диалог/опрос/storage — обзор, команда/storage — реестр). Отстающую
  // проекцию дочитываем (projectionLag); во время команды реестра — после неё (!busy).
  const registryRevision = model.registry?.revision,
    overviewRevision = resident?.overview?.revision;
  const projectionSeen = useRef({});
  const projectionReaders = useRef(null);
  projectionReaders.current = { sync: model.sync, reload: resident?.reload };
  useEffect(() => {
    if (model.busy) return;
    const seen = projectionSeen.current;
    const lag = projectionLag(registryRevision, overviewRevision, seen, model.isDemo);
    seen.overviewSeen = overviewRevision;
    if (lag === 'registry') {
      seen.registry = overviewRevision;
      projectionReaders.current.sync();
    } else if (lag === 'overview' && projectionReaders.current.reload) {
      seen.overview = registryRevision;
      projectionReaders.current.reload();
    }
  }, [registryRevision, overviewRevision, model.busy, model.isDemo]);
  return (
    <RegistryScreen
      {...detailRoute}
      model={{
        ...model,
        api: scoped,
        switchDemoActor: onSwitchActor,
        object: workspace.objects.find((o) => o.id === workspace.selectedObjectId),
      }}
      resident={resident}
      service={service}
      role={workspace.role}
      onTransfer={onTransfer}
      onRefresh={onRefresh}
    />
  );
}

function RegistryScreen({
  model,
  resident,
  role,
  service,
  onTransfer,
  onRefresh,
  detail,
  onOpenApartment,
  onCloseApartment,
}) {
  const opener = useRef(null);
  useEffect(() => {
    if (!detail && opener.current?.isConnected) opener.current.focus();
  }, [detail]);
  const developer = ['dev', 'manager'].includes(role);
  // Вкладки застройщика — apartmentTabs() прототипа (side developer), состояние передачи — из
  // проекции приглашений сервера; без неё (нет resident) — прежние вкладки.
  const developerTabs = developer && Boolean(resident);
  const [tab, setTab] = useState(
    developerTabs ? DEVELOPER_DEFAULT_TAB : developer ? 'all' : 'work',
  );
  const tabMatches = (a, t) =>
    developerTabs ? developerTabMatches(a, t, resident.byRow.get(a.id)) : matches(a, t);
  const [query, setQuery] = useState(''),
    [status, setStatus] = useState('all'),
    [tpl, setTpl] = useState('all'),
    [worker, setWorker] = useState('all'),
    [templateState, setTemplateState] = useState('all');
  const [storedSelection, setSelected] = useState([]),
    [target, setTarget] = useState('');
  const [report, setReport] = useState(null);
  const [transfer, setTransfer] = useState(null);
  const notify = useCabinetNotify();
  const [dialog, setDialog] = useState(null);
  function clear(dropSelection = true) {
    setTransfer(null);
    setReport(null);
    if (dropSelection) setSelected([]);
    model.invalidate();
  }
  function change(setter, value) {
    setter(value);
    clear(false);
  }
  function closeDetails() {
    model.invalidate();
    // Вкладки застройщика считаются по проекции приглашений: после сервиса в карточке — свежая.
    resident?.reload();
    onCloseApartment();
  }
  const controls = (
    <Button
      view="secondary"
      size="s"
      text="Обновить данные"
      disabled={model.busy}
      onClick={() => {
        clear();
        onRefresh();
      }}
    />
  );
  const {
    rows = [],
    templates = [],
    workers = [],
    roles,
    stages,
    capabilities,
  } = model.registry || {};
  const filteredRows = filterRegistryRows(
    rows.filter((a) => tabMatches(a, tab)),
    {
      query,
      templates,
      serviceTab: tab === 'service',
      status,
      tpl,
      worker,
      templateState,
      searchExtra: resident?.searchText,
    },
  );
  const filtered = (resident ? resident.filterRows(filteredRows) : filteredRows).sort(
    registryOrder,
  );
  const selectable = developer ? Boolean(resident) : role !== 'tech' && tab !== 'archive';
  const visibility = JSON.stringify(selectable ? filtered.map((row) => row.id) : []);
  useEffect(() => {
    const visible = new Set(JSON.parse(visibility));
    setSelected((current) =>
      current.every((id) => visible.has(id)) ? current : current.filter((id) => visible.has(id)),
    );
  }, [visibility]);
  const selected = storedSelection.filter(
      (id) => selectable && filtered.some((row) => row.id === id),
    ),
    checked = new Set(selected);
  if (!model.registry)
    return (
      <main>
        <H3 role="heading" aria-level={1}>
          Квартиры
        </H3>
        <p role="status">{model.busy ? 'Загрузка данных…' : 'Данные не загружены'}</p>
        {controls}
      </main>
    );
  const permissions = capabilities[role];
  const preview = model.preview,
    allowed = preview?.items.filter((a) => a.eligible).length || 0;
  const extraCount = [tpl, worker, templateState].filter((value) => value !== 'all').length;
  function toggle(id) {
    setTransfer(null);
    model.invalidate();
    setSelected((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }
  function prepare(kind) {
    setTransfer(null);
    setTarget('');
    model.prepare({ role, kind, ids: selected });
  }
  async function prepareTransfer() {
    const result = await model.runApi((api) => api.checkShipment({ apartmentIds: selected }));
    if (result) setTransfer(result.items);
  }
  async function commit() {
    const result = await model.assign(target);
    if (result) setSelected([]);
  }
  const columns = [
    ...(selectable
      ? [
          {
            id: 'pick',
            label: () => (
              <Checkbox
                aria-label="Выбрать все показанные"
                checked={!!filtered.length && filtered.every((a) => checked.has(a.id))}
                indeterminate={
                  filtered.some((a) => checked.has(a.id)) &&
                  !filtered.every((a) => checked.has(a.id))
                }
                disabled={!filtered.length}
                onChange={() => {
                  setTransfer(null);
                  model.invalidate();
                  setSelected(
                    filtered.every((a) => checked.has(a.id)) ? [] : filtered.map((a) => a.id),
                  );
                }}
              />
            ),
            width: 48,
            renderCell: (_, a) => (
              <Checkbox
                aria-label={`Выбрать квартиру ${a.number}`}
                checked={checked.has(a.id)}
                onChange={() => toggle(a.id)}
              />
            ),
          },
        ]
      : []),
    {
      id: 'number',
      label: 'Квартира',
      renderCell: (_, a) => (
        <div>
          <strong>{a.number}</strong>
          <small>{apartmentMeta(a)}</small>
        </div>
      ),
    },
    {
      id: 'templateLabel',
      label: 'Шаблон',
      renderCell: (_, a) => {
        const { state, name, version, note } = templateCell(a);
        const badge = (
          <Badge
            size={state.key === 'none' ? 'm' : 'xs'}
            view={templateViews[state.key]}
            appearance="transparent"
            text={templateStates[state.key]}
          />
        );
        return state.key === 'none' ? (
          badge
        ) : (
          <div>
            {name}
            <div className="registry-badges">
              <small>{version}</small>
              {badge}
            </div>
            {note && <small>{note}</small>}
          </div>
        );
      },
    },
    {
      id: 'kitLabel',
      label: 'Статус комплекта',
      renderCell: (_, a) => {
        const { type } = registryService(a);
        return (
          <div
            className="registry-badges"
            title={(a.attentionReasons || attentionReasons(a)).join('\n') || undefined}
          >
            <Badge
              size="m"
              view={kitViews[a.kitKey] || 'default'}
              appearance="transparent"
              text={a.kitLabel}
            />
            {type && <Badge size="s" view="negative" appearance="transparent" text={type} />}
          </div>
        );
      },
    },
    {
      id: 'deliveryLabel',
      label: 'Статус отгрузки',
      renderCell: (_, a) => (
        <Badge
          size="m"
          view={a.resident ? 'positive' : a.shipped ? 'accent' : 'default'}
          appearance="transparent"
          text={a.deliveryLabel}
        />
      ),
    },
    // apartmentTable прототипа: у застройщика вместо «Исполнитель» — «Приглашение» и
    // «Ответственный», во вкладке «Сервис» — ещё «Обращение».
    ...(developerTabs
      ? [
          ...resident.columns,
          ...(tab === 'service'
            ? [
                {
                  id: 'serviceLabel',
                  label: 'Обращение',
                  renderCell: (_, a) => a.serviceLabel || '—',
                },
              ]
            : []),
        ]
      : [
          tab === 'service'
            ? {
                // Эталон serviceRowLabel: «SRV-… · статус» или доработка, ниже исполнитель.
                id: 'workerLabel',
                label: 'Обращение / исполнитель',
                renderCell: (_, a) => (
                  <div>
                    {registryService(a, workers).label || '—'}
                    <small>{registryService(a, workers).workerLabel}</small>
                  </div>
                ),
              }
            : { id: 'workerLabel', label: 'Исполнитель' },
          ...(resident ? resident.columns : []),
        ]),
    {
      id: 'actions',
      label: () => <span className="registry-sr-only">Действия</span>,
      width: resident ? undefined : 132,
      renderCell: (_, a) => (
        <span className="registry-row-actions">
          <Button
            view="secondary"
            size="xxs"
            text="Открыть"
            onClick={(event) => {
              opener.current = event.currentTarget;
              model.invalidate();
              onOpenApartment(a.id);
            }}
          />
          {resident?.rowActions(a)}
        </span>
      ),
    },
  ];
  const apartment = rows.find((a) => a.id === detail);
  const reporting = reportAccess(model.registry, role);
  // Диалог UC-02 привязан к объекту и входу: при их смене он не показывается и не отправляет команд.
  // Одного флага реестра недостаточно: инженер должен быть среди ролей сессии интегратора.
  const apartmentsAllowed =
    !developer && permissions?.apartments === true && engineerCapable(model.registry.session);
  const dialogContext = JSON.stringify([
    model.registry.objectId,
    model.registry.session?.actorId,
    role,
  ]);
  const reportContext = JSON.stringify([
    model.registry.objectId,
    model.registry.session?.actorId,
    role,
    model.registry.revision,
  ]);
  return (
    <main aria-busy={model.busy}>
      <div hidden={Boolean(detail)}>
        {model.busy && <p role="status">Выполняется операция…</p>}
        {reporting.visible && report?.context === reportContext && (
          <div className="feedback">
            <Note role="status" text={report.text} view="positive" size="s" />
          </div>
        )}
        {resident?.elements}
        <fieldset disabled={model.busy} className="registry-fieldset">
          <header className="page-heading">
            <div>
              <H3 role="heading" aria-level={1}>
                Квартиры
              </H3>
              <BodyS className="muted">
                {model.registry.objectLabel || 'Объект'} · Квартир: {rows.length}
              </BodyS>
            </div>
            <div className="registry-heading-actions">
              {reporting.visible && (
                <ApartmentReportButton
                  rows={rows}
                  object={reporting.object}
                  userName={model.registry.session?.displayName || roles[role]}
                  stages={stages}
                  templates={templates}
                  workers={workers}
                  disabled={model.busy || Boolean(model.error)}
                  onSaved={(text) => setReport({ text, context: reportContext })}
                  onError={(text) => {
                    setReport(null);
                    notify(text, { view: 'negative' });
                  }}
                />
              )}
              {controls}
              {apartmentsAllowed && (
                <>
                  <Button
                    size="s"
                    view="secondary"
                    text="Добавить квартиру"
                    disabled={model.busy}
                    onClick={() => setDialog({ kind: 'add', context: dialogContext })}
                  />
                  <Button
                    size="s"
                    view={selected.length || dialog ? 'secondary' : 'accent'}
                    text="Импортировать список квартир"
                    disabled={model.busy}
                    onClick={() => setDialog({ kind: 'import', context: dialogContext })}
                  />
                </>
              )}
            </div>
          </header>
          <RegistryTabs
            value={tab}
            disabled={model.busy}
            onChange={(value) => change(setTab, value)}
            items={
              developerTabs
                ? Object.entries(DEVELOPER_TABS).map(([value, label]) => ({
                    value,
                    label,
                    count: rows.filter((a) => tabMatches(a, value)).length,
                  }))
                : Object.entries(tabs)
                    .filter(([id]) => !developer || id !== 'work')
                    .map(([value, label]) => ({
                      value,
                      label: developer && value === 'archive' ? 'У жителя' : label,
                      count: rows.filter((a) => matches(a, value)).length,
                    }))
            }
          />
          <section aria-label="Фильтры" className="filter-card">
            <div className="filters">
              <div className="registry-query">
                <TextField
                  aria-label="Поиск квартир"
                  size="s"
                  contentLeft={<SearchOutline aria-hidden="true" />}
                  value={query}
                  placeholder="Квартира, шаблон, исполнитель"
                  onChange={(e) => change(setQuery, e.target.value)}
                />
              </div>
              <Pick
                label="Статус комплекта"
                compact
                value={status}
                options={items(
                  // v8.12: у застройщика/менеджера только «Собран» и «Сервис и доработки».
                  developer
                    ? {
                        all: 'Все статусы комплекта',
                        packed: 'Собран',
                        service: 'Сервис и доработки',
                      }
                    : {
                        all: 'Все статусы комплекта',
                        ...stages,
                        service: 'Сервис и доработки',
                        attention: 'Требует внимания',
                        reassign: 'Требует переназначения',
                      },
                )}
                onChange={(v) => change(setStatus, v)}
              />
              {resident?.mineFilter}
              {model.registry.technician?.work && (
                <Button
                  view="secondary"
                  size="s"
                  text="Только мои"
                  aria-pressed={worker === model.registry.session.actorId}
                  onClick={() =>
                    change(
                      setWorker,
                      worker === model.registry.session.actorId
                        ? 'all'
                        : model.registry.session.actorId,
                    )
                  }
                />
              )}
              <Button
                view="secondary"
                size="s"
                text="Сбросить фильтры"
                onClick={() => {
                  setQuery('');
                  setStatus('all');
                  setTpl('all');
                  setWorker('all');
                  setTemplateState('all');
                  resident?.resetFilters();
                  clear(false);
                }}
              />
            </div>
            {resident?.filterControls}
            <CabinetDisclosure
              className="extra-filters"
              title={<>Дополнительные фильтры{extraCount ? ` · ${extraCount}` : ''}</>}
            >
              <div className="extra-filter-grid">
                <Pick
                  label="Шаблон"
                  value={tpl}
                  options={[
                    { value: 'all', label: 'Все шаблоны' },
                    { value: 'none', label: 'Не назначен' },
                    ...familyOptions(rows, templates),
                  ]}
                  onChange={(v) => change(setTpl, v)}
                />
                <Pick
                  label="Состояние шаблона в квартире"
                  value={templateState}
                  options={items({
                    all: 'Все состояния шаблона',
                    ...templateStates,
                  })}
                  onChange={(v) => change(setTemplateState, v)}
                />
                {/* v8.12: селекта «Исполнитель» у застройщика/менеджера нет. */}
                {!developer && (
                  <Pick
                    label="Исполнитель"
                    value={worker}
                    options={[
                      { value: 'all', label: 'Все исполнители' },
                      { value: 'none', label: 'Не назначен' },
                      ...workers.map((w) => ({ value: w.id, label: w.name })),
                    ]}
                    onChange={(v) => change(setWorker, v)}
                  />
                )}
              </div>
            </CabinetDisclosure>
          </section>
          <div className="selection-line">
            <span className="muted">Найдено: {filtered.length}</span>
          </div>
          {selectable && selected.length > 0 && (
            <div className="batchbar">
              <strong>Выбрано: {selected.length}</strong>
              {permissions.template && (
                <Button
                  size="s"
                  view={!preview && !transfer ? 'accent' : 'secondary'}
                  text="Назначить шаблон"
                  onClick={() => prepare('template')}
                />
              )}
              {permissions.worker && (
                <Button
                  size="s"
                  view={!permissions.template && !preview && !transfer ? 'accent' : 'secondary'}
                  text={
                    selected.every((id) =>
                      filtered.some(
                        (r) => r.id === id && r.worker && !['K1', 'K2'].includes(r.kitStatus),
                      ),
                    )
                      ? 'Сменить наладчика'
                      : 'Назначить наладчика'
                  }
                  onClick={() => prepare('worker')}
                />
              )}
              {permissions.worker &&
                selected.some((id) =>
                  filtered.some(
                    (r) => r.id === id && r.worker && ['K1', 'K2'].includes(r.kitStatus),
                  ),
                ) && (
                  <Button
                    size="s"
                    view="secondary"
                    text="Снять назначение"
                    onClick={() => prepare('release-worker')}
                  />
                )}
              {permissions.template &&
                selected.some((id) =>
                  filtered.some((r) => r.id === id && r.kitStatus === 'K2'),
                ) && (
                  <Button
                    size="s"
                    view="secondary"
                    text="Снять шаблон"
                    onClick={() => prepare('clear-template')}
                  />
                )}
              {tab !== 'archive' && resident?.batchButtons(selected, () => setSelected([]))}
              {onTransfer && (
                <Button
                  size="s"
                  view="secondary"
                  text="Подготовить передачу застройщику"
                  onClick={prepareTransfer}
                />
              )}
              <Button size="s" view="secondary" text="Снять выбор" onClick={clear} />
            </div>
          )}
          {transfer && (
            <section className="confirmation" aria-label="Подготовить передачу">
              <H4 as="h2">Подготовить передачу</H4>
              <p>
                Выбрано {transfer.length}. Доступно: {transfer.filter((item) => item.ok).length}.
                Исключено: {transfer.filter((item) => !item.ok).length}.
              </p>
              <ul>
                {transfer.map((item) => (
                  <li key={item.apartmentId}>
                    {item.label}: {item.ok ? 'Доступна' : item.message}
                  </li>
                ))}
              </ul>
              <p>Исключённые квартиры не изменятся.</p>
              <div className="actions">
                {transfer.some((item) => item.ok) && (
                  <Button
                    size="s"
                    view="secondary"
                    text={`К отгрузке (${transfer.filter((item) => item.ok).length})`}
                    onClick={() =>
                      onTransfer(transfer.filter((item) => item.ok).map((item) => item.apartmentId))
                    }
                  />
                )}
                <Button size="s" view="secondary" text="Отмена" onClick={() => setTransfer(null)} />
              </div>
            </section>
          )}
          {preview && (
            <section className="confirmation" aria-label="Подтверждение назначения">
              <H4 role="heading" aria-level={2}>
                {
                  {
                    template: 'Назначение шаблона',
                    worker: 'Назначение наладчика',
                    'release-worker': 'Снять назначение',
                    'clear-template': 'Снять шаблон',
                  }[preview.kind]
                }
              </H4>
              <p>
                Выбрано: {preview.items.length}. Доступно: {allowed}. Исключено:{' '}
                {preview.items.length - allowed}.
              </p>
              <ul>
                {preview.items.map((a) => (
                  <li key={a.id}>
                    Квартира {a.number}: {a.reason || 'Доступна'}
                  </li>
                ))}
              </ul>
              {!['release-worker', 'clear-template'].includes(preview.kind) && (
                <Pick
                  label="Новое значение"
                  value={target}
                  options={(preview.kind === 'template'
                    ? templates.filter((t) => !t.archived)
                    : workers
                  ).map((x) => ({
                    value: x.id,
                    label: x.name + (x.version ? ` · v${x.version}` : ''),
                  }))}
                  onChange={setTarget}
                />
              )}
              <p>
                Исключённые квартиры не изменятся. Назначение заменится только у доступных квартир.
              </p>
              <div className="actions">
                <Button
                  size="s"
                  view="accent"
                  text={
                    ['release-worker', 'clear-template'].includes(preview.kind)
                      ? 'Подтвердить снятие'
                      : 'Подтвердить назначение'
                  }
                  disabled={
                    (!target && !['release-worker', 'clear-template'].includes(preview.kind)) ||
                    !allowed
                  }
                  onClick={commit}
                />
                <Button size="s" view="secondary" text="Отмена" onClick={model.invalidate} />
              </div>
            </section>
          )}
          <div
            id="registry-panel"
            role="tabpanel"
            aria-labelledby={`registry-tab-${tab}`}
            tabIndex={0}
            className={`workspace${apartment ? ' has-panel' : ''}`}
          >
            <div className="registry-content">
              <section aria-label="Реестр квартир" className="table-wrap">
                <Table
                  data={filtered}
                  columns={columns}
                  stickyHeader
                  setRowProps={(a) => ({
                    'aria-selected': selectable ? checked.has(a.id) : undefined,
                  })}
                />
                {!filtered.length && (
                  <p role="status" className="empty">
                    Квартиры не найдены. Измените фильтры.
                  </p>
                )}
              </section>
              <BodyXS className="table-footer">
                Показано {filtered.length} из {rows.filter((a) => tabMatches(a, tab)).length} ·
                Счётчики вкладок — до фильтрации
              </BodyXS>
            </div>
          </div>
        </fieldset>
      </div>
      {detail && !apartment && (
        <section aria-label="Карточка квартиры">
          <p role="status">Квартира недоступна в этом объекте.</p>
          <Button size="s" view="secondary" text="Вернуться в реестр" onClick={closeDetails} />
        </section>
      )}
      {apartment && (
        <ApartmentPanel
          key={JSON.stringify([
            model.registry.objectId,
            model.registry.session.actorId,
            apartment.id,
          ])}
          apartment={apartment}
          model={model}
          role={role}
          service={service}
          responsibleStrip={resident?.strip(apartment)}
          onServiceChanged={resident?.reload}
          toast={notify}
          onClose={closeDetails}
          onOpenApartment={onOpenApartment}
          onAssign={(id) => {
            // Снятие блокировки «Требует переназначения»: реестр с выбранной квартирой и
            // открытым предпросмотром смены наладчика.
            closeDetails();
            setTab('work');
            setSelected([id]);
            setTransfer(null);
            setTarget('');
            model.prepare({ role, kind: 'worker', ids: [id] });
          }}
        />
      )}
      {dialog?.context === dialogContext && apartmentsAllowed && (
        <ApartmentDialog
          key={dialog.context + dialog.kind}
          kind={dialog.kind}
          role={role}
          objectLabel={model.registry.objectLabel || ''}
          rows={rows}
          model={model}
          toast={notify}
          onClose={() => setDialog(null)}
          onDone={(message) => {
            // v8.12 resetList(): после успешного добавления/импорта сбрасываются выбор и фильтры,
            // открывается «В работе» — новая квартира видна. Отмена и ошибка фильтры не трогают.
            setDialog(null);
            setQuery('');
            setStatus('all');
            setTpl('all');
            setWorker('all');
            setTemplateState('all');
            setTab('work');
            clear();
            notify(message);
          }}
        />
      )}
    </main>
  );
}

// Предпросмотры UC-02 идут через тот же API, привязанный к выбранному объекту, что и реестр.
function ApartmentDialog({ kind, model, ...props }) {
  const Dialog = kind === 'add' ? AddApartmentDialog : ApartmentImportDialog;
  const query = useCallback((operation) => operation(model.api), [model.api]);
  return <Dialog {...props} query={query} run={model.runApi} />;
}

function Root() {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const route = parseResidentRoute(hash);
  // Кабинет сотрудника на публичном маршруте не монтируется: сессия не запрашивается.
  if (!route) return <Cabinet RegistrySection={RegistrySection} />;
  const key = `${route.kind}:${route.token ?? 'invalid'}`;
  return (
    <Suspense fallback={null}>
      {route.kind === 'receive' && PwaReceive ? (
        <PwaReceive key={key} token={route.token} onNotice={notifyFailure} />
      ) : (
        <ResidentApp
          key={key}
          token={route.kind === 'resident' ? route.token : null}
          onNotice={notifyFailure}
        />
      )}
    </Suspense>
  );
}

createRoot(document.getElementById('root')).render(
  <PopupProvider>
    <NotificationsProvider placement="bottom-right">
      <CabinetNotifyScope>
        <ErrorBoundary scope="page">
          <Root />
        </ErrorBoundary>
      </CabinetNotifyScope>
    </NotificationsProvider>
  </PopupProvider>,
);
