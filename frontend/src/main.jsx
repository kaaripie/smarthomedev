import React, { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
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
  Select,
  PopupProvider,
} from '@salutejs/sdds-serv';
import '@salutejs/sdds-themes/css/sdds_serv__light.css';
import { useRegistry } from './useRegistry.mjs';
import { ApartmentPanel } from './ApartmentPanel.jsx';
import { RegistryTabs } from './RegistryTabs.jsx';
import { ApartmentReportButton } from './registry/ApartmentReportButton.jsx';
import { reportAccess } from './registry/report.mjs';
import { demoBuild } from './build-mode.mjs';
import { DemoResetMenu, DemoRolePicker, useDemoRole } from './demo/DemoControls.jsx';
import { templateStateLabel } from './presentation.mjs';
import { filterRegistryRows, templateStates } from './registry-view.mjs';
import './styles.css';

const tabs = {
  work: 'В работе',
  all: 'Все',
  handed: 'Переданы застройщику',
  service: 'Сервис и доработки',
  archive: 'Архив',
};
const kitViews = { packed: 'positive', pause: 'warning', design: 'warning' };
const useRoleSelection = demoBuild ? useDemoRole : () => [];
const items = (dict) => Object.entries(dict).map(([value, label]) => ({ value, label }));
function Pick({ label, value, options, onChange }) {
  return (
    <div>
      <Select
        label={label}
        labelPlacement="outer"
        items={options}
        value={value}
        onChange={(...args) => {
          const v = args.find((x) => typeof x === 'string');
          if (v !== undefined) onChange(v);
        }}
      />
    </div>
  );
}
const matches = (a, t) =>
  t === 'all' ||
  (t === 'work' && !a.shipped && !a.resident) ||
  (t === 'handed' && a.shipped && !a.resident) ||
  (t === 'service' && (a.service || a.rework)) ||
  (t === 'archive' && a.resident);

function App() {
  const model = useRegistry();
  const session = model.registry?.session;
  const screenKey = session ? `${session.actorId}:${session.role}` : 'demo';
  return <RegistryScreen key={screenKey} model={model} />;
}

function RegistryScreen({ model }) {
  const opener = useRef(null);
  const [demoRole, setRole] = useRoleSelection();
  const isDemo = demoBuild && model.isDemo;
  const role = isDemo ? demoRole : model.registry?.session?.role;
  const [tab, setTab] = useState('work');
  const [query, setQuery] = useState(''),
    [status, setStatus] = useState('all'),
    [tpl, setTpl] = useState('all'),
    [worker, setWorker] = useState('all'),
    [templateState, setTemplateState] = useState('all');
  const [selected, setSelected] = useState([]),
    [target, setTarget] = useState(''),
    [detail, setDetail] = useState(null);
  const [report, setReport] = useState(null);
  function clear() {
    setReport(null);
    setSelected([]);
    setDetail(null);
    model.invalidate();
  }
  function change(setter, value) {
    setter(value);
    clear();
  }
  function closeDetails() {
    model.invalidate();
    setDetail(null);
    opener.current?.focus();
  }
  const controls = (
    <div className="actions">
      <Button
        view="secondary"
        text="Обновить данные"
        disabled={model.busy}
        onClick={() => {
          clear();
          model.refresh();
        }}
      />
      {isDemo && (
        <DemoResetMenu
          disabled={model.busy}
          onReset={() => {
            clear();
            model.reset();
          }}
        />
      )}
    </div>
  );
  if (!model.registry)
    return (
      <main>
        <H3 role="heading" aria-level={1}>
          Квартиры
        </H3>
        <p role="status">{model.busy ? 'Загрузка данных…' : 'Данные не загружены'}</p>
        {model.error && <Note role="alert" text={model.error} view="negative" size="s" />}
        {controls}
      </main>
    );
  const { rows, templates, workers, roles, stages, capabilities } = model.registry;
  const filtered = filterRegistryRows(
    rows.filter((a) => matches(a, tab)),
    { query, status, tpl, worker, templateState },
  ).sort((a, b) => String(a.number).localeCompare(String(b.number), 'ru', { numeric: true }));
  const checked = new Set(selected),
    selectable = role !== 'tech' && tab !== 'archive',
    permissions = capabilities[role];
  const preview = model.preview,
    allowed = preview?.items.filter((a) => a.eligible).length || 0;
  const extraCount = [tpl, worker, templateState].filter((value) => value !== 'all').length;
  function toggle(id) {
    model.invalidate();
    setSelected((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }
  function prepare(kind) {
    setTarget('');
    model.prepare({ role, kind, ids: selected });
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
            label: 'Выбор',
            width: 64,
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
          <small>
            Этаж {a.floor} · секция {a.section}
          </small>
        </div>
      ),
    },
    {
      id: 'templateLabel',
      label: 'Фактический шаблон',
      renderCell: (_, a) => (
        <div>
          {a.templateLabel}
          <small>{a.tpl ? `v${a.version}` : 'Наладка недоступна'}</small>
        </div>
      ),
    },
    {
      id: 'kitLabel',
      label: 'Комплект',
      renderCell: (_, a) => (
        <div>
          <Badge
            text={a.kitLabel}
            view={kitViews[a.kitKey] || 'default'}
            appearance="transparent"
            size="s"
          />
          {a.problem && <small className="problem">{a.problem}</small>}
        </div>
      ),
    },
    {
      id: 'changes',
      label: 'Изменения',
      renderCell: (_, a) => (
        <div>
          {templateStateLabel(a)}
          {a.workCase && <small>{a.workCase.status}</small>}
          {!a.workCase && a.service && <small>Сервис</small>}
          {!a.workCase && a.rework && <small>Доработка</small>}
        </div>
      ),
    },
    { id: 'deliveryLabel', label: 'Отгрузка' },
    { id: 'workerLabel', label: 'Исполнитель' },
    {
      id: 'actions',
      label: 'Сведения',
      width: 132,
      renderCell: (_, a) => (
        <Button
          view="secondary"
          text="Сведения"
          onClick={(event) => {
            opener.current = event.currentTarget;
            model.invalidate();
            setDetail(a.id);
          }}
        />
      ),
    },
  ];
  const apartment = rows.find((a) => a.id === detail);
  const reporting = reportAccess(model.registry, role);
  const reportContext = JSON.stringify([
    model.registry.objectId,
    model.registry.session?.actorId,
    role,
    model.registry.revision,
  ]);
  return (
    <main aria-busy={model.busy}>
      <div className="page-toolbar">
        <BodyXS className="muted">Умные квартиры / Реестр интегратора</BodyXS>
        {controls}
      </div>
      {model.busy && <p role="status">Выполняется операция…</p>}
      {!apartment && model.error && (
        <div className="feedback">
          <Note role="alert" text={model.error} view="negative" size="s" />
        </div>
      )}
      {reporting.visible && report?.context === reportContext && (
        <div className="feedback">
          <Note
            role={report.error ? 'alert' : 'status'}
            text={report.text}
            view={report.error ? 'negative' : 'positive'}
            size="s"
          />
        </div>
      )}
      {!apartment && model.notice && (
        <div className="feedback">
          <Note role="status" text={model.notice} view="positive" size="s" />
        </div>
      )}
      <fieldset disabled={model.busy} className="registry-fieldset">
        <header className="page-heading">
          <div>
            <H3 role="heading" aria-level={1}>
              Квартиры
            </H3>
            <BodyS className="muted">
              {isDemo
                ? 'Объект 1 · Демонстрационный объект'
                : model.registry.objectLabel || 'Объект'}{' '}
              · {rows.length} квартир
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
                onError={(text) => setReport({ text, context: reportContext, error: true })}
              />
            )}
            {isDemo ? (
              <DemoRolePicker
                value={role}
                roles={roles}
                disabled={model.busy}
                onChange={(v) => change(setRole, v)}
              />
            ) : (
              <BodyS>
                {model.registry.session.displayName} · {roles[role]}
              </BodyS>
            )}
          </div>
        </header>
        <RegistryTabs
          value={tab}
          disabled={model.busy}
          onChange={(value) => change(setTab, value)}
          items={Object.entries(tabs).map(([value, label]) => ({
            value,
            label,
            count: rows.filter((a) => matches(a, value)).length,
          }))}
        />
        <section aria-label="Фильтры" className="filter-card">
          <div className="filters">
            <div>
              <span className="field-label">Поиск по реестру</span>
              <TextField
                aria-label="Поиск квартир"
                value={query}
                placeholder="Квартира, шаблон, исполнитель"
                onChange={(e) => change(setQuery, e.target.value)}
              />
            </div>
            <Pick
              label="Статус комплекта"
              value={status}
              options={items({
                all: 'Все статусы',
                ...stages,
                service: 'Сервис и доработки',
                attention: 'Требует внимания',
              })}
              onChange={(v) => change(setStatus, v)}
            />
            <Button
              view="secondary"
              text="Сбросить фильтры"
              onClick={() => {
                setQuery('');
                setStatus('all');
                setTpl('all');
                setWorker('all');
                setTemplateState('all');
                clear();
              }}
            />
          </div>
          <details className="extra-filters">
            <summary>Дополнительные фильтры{extraCount ? ` · ${extraCount}` : ''}</summary>
            <div className="extra-filter-grid">
              <Pick
                label="Шаблон"
                value={tpl}
                options={[
                  { value: 'all', label: 'Все шаблоны' },
                  { value: 'none', label: 'Не назначен' },
                  ...templates.map((t) => ({ value: t.id, label: `${t.name} · v${t.version}` })),
                ]}
                onChange={(v) => change(setTpl, v)}
              />
              <Pick
                label="Состояние шаблона в квартире"
                value={templateState}
                options={items({
                  all: 'Все состояния шаблона',
                  ...templateStates,
                  rework: 'Назначены работы по обновлению',
                })}
                onChange={(v) => change(setTemplateState, v)}
              />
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
            </div>
          </details>
        </section>
        {selectable && (
          <div className="selection-line">
            <Checkbox
              label="Выбрать все показанные"
              checked={!!filtered.length && filtered.every((a) => checked.has(a.id))}
              indeterminate={
                filtered.some((a) => checked.has(a.id)) && !filtered.every((a) => checked.has(a.id))
              }
              disabled={!filtered.length}
              onChange={() => {
                model.invalidate();
                setSelected(
                  filtered.every((a) => checked.has(a.id)) ? [] : filtered.map((a) => a.id),
                );
              }}
            />
            <span className="muted">Найдено: {filtered.length}</span>
          </div>
        )}
        {selectable && selected.length > 0 && (
          <div className="batchbar">
            <strong>Выбрано: {selected.length}</strong>
            {permissions.template && (
              <Button text="Назначить шаблон" onClick={() => prepare('template')} />
            )}
            {permissions.worker && (
              <Button text="Назначить наладчика" onClick={() => prepare('worker')} />
            )}
            <Button view="secondary" text="Снять выбор" onClick={clear} />
          </div>
        )}
        {preview && (
          <section className="confirmation" aria-label="Подтверждение назначения">
            <H4 role="heading" aria-level={2}>
              {preview.kind === 'template' ? 'Назначение шаблона' : 'Назначение наладчика'}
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
            <Pick
              label="Новое значение"
              value={target}
              options={(preview.kind === 'template' ? templates : workers).map((x) => ({
                value: x.id,
                label: x.name + (x.version ? ` · v${x.version}` : ''),
              }))}
              onChange={setTarget}
            />
            <p>
              Исключённые квартиры не изменятся. Назначение заменится только у доступных квартир.
            </p>
            <div className="actions">
              <Button
                text="Подтвердить назначение"
                disabled={!target || !allowed}
                onClick={commit}
              />
              <Button view="secondary" text="Отмена" onClick={model.invalidate} />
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
              {filtered.length ? (
                <Table data={filtered} columns={columns} />
              ) : (
                <p className="empty">Квартиры не найдены. Измените фильтры.</p>
              )}
            </section>
            <BodyXS className="table-footer">
              Показано {filtered.length} из {rows.filter((a) => matches(a, tab)).length} · Счётчики
              вкладок — до фильтрации
            </BodyXS>
          </div>
          {apartment && (
            <ApartmentPanel
              apartment={apartment}
              model={model}
              role={role}
              onClose={closeDetails}
            />
          )}
        </div>
      </fieldset>
    </main>
  );
}
createRoot(document.getElementById('root')).render(
  <PopupProvider>
    <App />
  </PopupProvider>,
);
