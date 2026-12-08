import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, Table, Checkbox, TextField, Select, PopupProvider } from '@salutejs/sdds-serv';
import '@salutejs/sdds-themes/css/sdds_serv__light.css';
import { useRegistry } from './useRegistry.mjs';
import { VersionDecision } from './VersionDecision.jsx';
import { filterRegistryRows, templateStateOf, templateStates } from './registry-view.mjs';
import './styles.css';
const tabs = {
  work: 'В работе',
  all: 'Все',
  handed: 'Переданы застройщику',
  service: 'Сервис и доработки',
  archive: 'Архив',
};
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
  const [role, setRole] = useState('engineer'),
    [tab, setTab] = useState('work');
  const [query, setQuery] = useState(''),
    [status, setStatus] = useState('all'),
    [tpl, setTpl] = useState('all'),
    [worker, setWorker] = useState('all'),
    [templateState, setTemplateState] = useState('all');
  const [selected, setSelected] = useState([]),
    [target, setTarget] = useState(''),
    [detail, setDetail] = useState(null);
  function clear() {
    setSelected([]);
    setDetail(null);
    model.invalidate();
  }
  function change(setter, value) {
    setter(value);
    clear();
  }
  function reset() {
    if (window.confirm('Сбросить изменения демонстрационных данных?')) {
      clear();
      model.reset();
    }
  }
  const controls = (
    <div className="actions">
      <Button
        text="Обновить данные"
        disabled={model.busy}
        onClick={() => {
          clear();
          model.refresh();
        }}
      />
      <Button view="secondary" text="Сбросить демоданные" disabled={model.busy} onClick={reset} />
    </div>
  );
  if (!model.registry)
    return (
      <main>
        <h1>Квартиры</h1>
        <p role="status">{model.busy ? 'Загрузка данных…' : 'Данные не загружены'}</p>
        {model.error && <p role="alert">{model.error}</p>}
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
            width: 76,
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
      width: 140,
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
      label: 'Шаблон',
      width: 220,
      renderCell: (_, a) => (
        <div>
          {a.templateLabel}
          <small>
            {a.tpl ? `v${a.version} · ${templateStateOf(a).label}` : 'Наладка недоступна'}
          </small>
        </div>
      ),
    },
    {
      id: 'kitLabel',
      label: 'Статус комплекта',
      width: 210,
      renderCell: (_, a) => (
        <div>
          <span className={`tag ${a.kitKey}`}>{a.kitLabel}</span>
          {a.service && <small>Сервис</small>}
          {a.rework && <small>Доработка</small>}
          {a.problem && <small className="problem">{a.problem}</small>}
        </div>
      ),
    },
    { id: 'deliveryLabel', label: 'Статус отгрузки', width: 180 },
    { id: 'workerLabel', label: 'Исполнитель', width: 180 },
    {
      id: 'actions',
      label: 'Сведения',
      width: 150,
      renderCell: (_, a) => (
        <Button
          view="secondary"
          text="Сведения"
          onClick={() => {
            model.invalidate();
            setDetail(a.id);
          }}
        />
      ),
    },
  ];
  const apartment = rows.find((a) => a.id === detail);
  return (
    <main aria-busy={model.busy}>
      <div className="demo">
        <span>Демо-API · этап 1 · Только реестр интегратора</span>
        {controls}
      </div>
      {model.busy && <p role="status">Выполняется операция…</p>}
      {model.error && (
        <p role="alert" className="scope">
          {model.error}
        </p>
      )}
      {model.notice && (
        <p role="status" className="scope">
          {model.notice}
        </p>
      )}
      <fieldset disabled={model.busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <header>
          <div>
            <p className="eyebrow">Умные квартиры / Демонстрационный объект</p>
            <h1>Квартиры</h1>
            <p>Объект 1 · Квартир: {rows.length}</p>
          </div>
          <div className="role">
            <Pick
              label="Роль"
              value={role}
              options={items(roles)}
              onChange={(v) => change(setRole, v)}
            />
          </div>
        </header>
        <aside className="scope">
          React обращается к асинхронному демо-API. Данные синтетические и сохраняются в браузере.
          Настоящего сервера и авторизации нет. Полная карточка, импорт, отгрузка, приглашения и
          сервис пока не перенесены.
        </aside>
        <nav aria-label="Разделы квартир" className="tabs">
          {Object.entries(tabs).map(([key, title]) => (
            <Button
              key={key}
              view={tab === key ? 'accent' : 'secondary'}
              text={`${title} (${rows.filter((a) => matches(a, key)).length})`}
              aria-pressed={tab === key}
              onClick={() => change(setTab, key)}
            />
          ))}
        </nav>
        <section aria-label="Фильтры" className="filters">
          <div>
            <span className="field-label">Поиск по всем полям</span>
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
            options={items({ all: 'Все состояния шаблона', ...templateStates })}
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
        </section>
        {selectable && (
          <div className="batchbar">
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
            <span>Выбрано: {selected.length}</span>
            {permissions.template && (
              <Button
                text="Назначить шаблон"
                disabled={!selected.length}
                onClick={() => prepare('template')}
              />
            )}
            {permissions.worker && (
              <Button
                text="Назначить наладчика"
                disabled={!selected.length}
                onClick={() => prepare('worker')}
              />
            )}
            <Button
              view="secondary"
              text="Снять выбор"
              disabled={!selected.length}
              onClick={clear}
            />
          </div>
        )}
        {preview && (
          <section className="confirmation" aria-label="Подтверждение назначения">
            <h2>{preview.kind === 'template' ? 'Назначение шаблона' : 'Назначение наладчика'}</h2>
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
              Исключённые квартиры не изменятся. Назначенное значение будет заменено у доступных
              квартир.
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
        <section aria-label="Реестр квартир" className="table-wrap">
          {filtered.length ? (
            <Table data={filtered} columns={columns} />
          ) : (
            <p className="empty">Квартиры не найдены. Измените фильтры.</p>
          )}
        </section>
        <p className="muted">
          Показано {filtered.length} из {rows.filter((a) => matches(a, tab)).length} · Счётчики
          вкладок — до фильтрации. При смене контекста выбор снимается.
        </p>
        {apartment && (
          <section className="confirmation">
            <h2>Квартира {apartment.number}</h2>
            <p>
              {apartment.kitLabel} · {apartment.deliveryLabel}
            </p>
            <p>Состояние шаблона: {templateStateOf(apartment).label}</p>
            <VersionDecision
              key={`${role}:${apartment.id}:${model.registry.revision}`}
              model={model}
              apartment={apartment}
              role={role}
            />
            <p>Краткие сведения реестра, не полная карточка наладки.</p>
            <Button
              view="secondary"
              text="Закрыть сведения"
              onClick={() => {
                model.invalidate();
                setDetail(null);
              }}
            />
          </section>
        )}
      </fieldset>
    </main>
  );
}
createRoot(document.getElementById('root')).render(
  <PopupProvider>
    <App />
  </PopupProvider>,
);
