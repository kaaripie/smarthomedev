import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, Table, Checkbox, TextField, Select, PopupProvider } from '@salutejs/sdds-serv';
import '@salutejs/sdds-themes/css/sdds_serv__light.css';
import { roles, stages, templates, workers, seed, can, templateOf, stage, delivery, reason, inTab, applyBatch } from './domain.mjs';
import './styles.css';

const KEY = 'smarthome-sdds-registry-v1';
const tabs = { work: 'В работе', all: 'Все', handed: 'Переданы застройщику', service: 'Сервис и доработки', archive: 'Архив' };
const items = dict => Object.entries(dict).map(([value, label]) => ({ value, label }));
function Pick({ label, value, options, onChange }) {
  return <div><span className="field-label">{label}</span><Select aria-label={label} items={options} value={value} onChange={(...args) => { const val = args.find(x => typeof x === 'string'); if (val !== undefined) onChange(val); }} /></div>;
}
function load() {
  try { const data = JSON.parse(localStorage.getItem(KEY)); if (data?.schema === 1 && Array.isArray(data.rows) && data.rows.length === seed.length && seed.every(s => data.rows.some(a => a.id === s.id))) return data.rows; } catch {}
  return structuredClone(seed);
}
function App() {
  const [rows, setRows] = useState(load), [role, setRole] = useState('engineer');
  const [tab, setTab] = useState('work'), [query, setQuery] = useState(''), [status, setStatus] = useState('all');
  const [tpl, setTpl] = useState('all'), [worker, setWorker] = useState('all');
  const [selected, setSelected] = useState([]), [batch, setBatch] = useState(null), [target, setTarget] = useState('');
  const [notice, setNotice] = useState(''), [detail, setDetail] = useState(null);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ schema: 1, rows })); } catch { setNotice('Не удалось сохранить демоданные в браузере'); } }, [rows]);
  const clearContext = () => { setSelected([]); setBatch(null); setDetail(null); };
  const filtered = useMemo(() => rows.filter(a => inTab(a, tab)).filter(a => {
    const t = templateOf(a), w = workers.find(p => p.id === a.worker);
    const text = [a.number, a.floor, a.section, t?.name, t && `v${t.version}`, w?.name, stages[stage(a)], delivery(a), a.problem].join(' ').toLocaleLowerCase('ru');
    return text.includes(query.trim().toLocaleLowerCase('ru')) && (status === 'all' || status === stage(a) || status === 'attention' && !!a.problem) && (tpl === 'all' || (tpl === 'none' ? !t : tpl === a.tpl)) && (worker === 'all' || (worker === 'none' ? !a.worker : worker === a.worker));
  }).sort((a, b) => String(a.number).localeCompare(String(b.number), 'ru', { numeric: true })), [rows, tab, query, status, tpl, worker]);
  const selectable = role !== 'tech' && tab !== 'archive';
  const checked = new Set(selected);
  const toggle = id => setSelected(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]);
  const updateFilter = (setter, value) => { setter(value); clearContext(); };
  const openBatch = kind => { setBatch(kind); setTarget(''); setNotice(''); };
  const picked = rows.filter(a => checked.has(a.id));
  const eligible = batch ? picked.filter(a => !reason(a, batch)) : [];
  function commit() {
    try {
      const result = applyBatch(rows, selected, batch, target, role);
      setRows(result.rows); setNotice(`Изменено: ${result.count}. Пропущено: ${picked.length - result.count}.`); clearContext();
    } catch (error) { setNotice(error.message); }
  }
  const columns = [
    ...(selectable ? [{ id: 'pick', label: 'Выбор', width: 76, renderCell: (_, row) => <Checkbox aria-label={`Выбрать квартиру ${row.number}`} checked={checked.has(row.id)} onChange={() => toggle(row.id)} /> }] : []),
    { id: 'number', label: 'Квартира', width: 140, enableSorting: true, renderCell: (_, a) => <div><strong>{a.number}</strong><small>Этаж {a.floor} · секция {a.section}</small></div> },
    { id: 'templateLabel', label: 'Шаблон', width: 220, renderCell: (_, a) => <div>{templateOf(a)?.name || 'Не назначен'}<small>{templateOf(a) ? `v${a.version} · Применён` : 'Наладка недоступна'}</small></div> },
    { id: 'kitLabel', label: 'Статус комплекта', width: 210, renderCell: (_, a) => <div><span className={`tag ${stage(a)}`}>{stages[stage(a)]}</span>{a.service && <small>Сервис</small>}{a.rework && <small>Доработка</small>}{a.problem && <small className="problem">{a.problem}</small>}</div> },
    { id: 'deliveryLabel', label: 'Статус отгрузки', width: 180 },
    { id: 'workerLabel', label: 'Исполнитель', width: 180 },
    { id: 'actions', label: 'Сведения', width: 150, renderCell: (_, a) => <Button view="secondary" text="Сведения" onClick={() => setDetail(a.id)} /> },
  ];
  const data = filtered.map(a => ({ ...a, templateLabel: templateOf(a)?.name || '', kitLabel: stages[stage(a)], deliveryLabel: delivery(a), workerLabel: workers.find(w => w.id === a.worker)?.name || 'Не назначен' }));
  const shownDetail = rows.find(a => a.id === detail);
  return <main>
    <div className="demo"><span>Демо · этап 1 · Только реестр интегратора</span><Button view="secondary" text="Сбросить демоданные" onClick={() => { if (window.confirm('Сбросить изменения демонстрационных данных?')) { setRows(structuredClone(seed)); clearContext(); setNotice('Демоданные сброшены'); } }} /></div>
    <header><div><p className="eyebrow">Умные квартиры / Демонстрационный объект</p><h1>Квартиры</h1><p>Объект 1 · Квартир: {rows.length}</p></div><div className="role"><Pick label="Роль" value={role} options={items(roles)} onChange={v => { setRole(v); clearContext(); }} /></div></header>
    <aside className="scope">Настоящие компоненты SDDS Serv. Данные синтетические и сохраняются только в этом браузере. Полная карточка, импорт, отгрузка, приглашения и рабочие процессы сервиса пока не перенесены. Клиентские ограничения не заменяют проверки Go API.</aside>
    <nav aria-label="Разделы квартир" className="tabs">{Object.entries(tabs).map(([key, title]) => <Button key={key} view={tab === key ? 'accent' : 'secondary'} text={`${title} (${rows.filter(a => inTab(a, key)).length})`} aria-pressed={tab === key} onClick={() => updateFilter(setTab, key)} />)}</nav>
    <section aria-label="Фильтры" className="filters">
      <div><span className="field-label">Поиск по всем полям</span><TextField aria-label="Поиск квартир" value={query} placeholder="Квартира, шаблон, исполнитель" onChange={e => updateFilter(setQuery, e.target.value)} /></div>
      <Pick label="Статус комплекта" value={status} options={items({ all: 'Все статусы', ...stages, attention: 'Требует внимания' })} onChange={v => updateFilter(setStatus, v)} />
      <Pick label="Шаблон" value={tpl} options={[{ value: 'all', label: 'Все шаблоны' }, { value: 'none', label: 'Не назначен' }, ...templates.map(t => ({ value: t.id, label: `${t.name} · v${t.version}` }))]} onChange={v => updateFilter(setTpl, v)} />
      <Pick label="Исполнитель" value={worker} options={[{ value: 'all', label: 'Все исполнители' }, { value: 'none', label: 'Не назначен' }, ...workers.map(w => ({ value: w.id, label: w.name }))]} onChange={v => updateFilter(setWorker, v)} />
      <Button view="secondary" text="Сбросить фильтры" onClick={() => { setQuery(''); setStatus('all'); setTpl('all'); setWorker('all'); clearContext(); }} />
    </section>
    {selectable && <div className="batchbar"><Checkbox label="Выбрать все показанные" checked={!!filtered.length && filtered.every(a => checked.has(a.id))} indeterminate={filtered.some(a => checked.has(a.id)) && !filtered.every(a => checked.has(a.id))} disabled={!filtered.length} onChange={() => { setSelected(filtered.every(a => checked.has(a.id)) ? [] : filtered.map(a => a.id)); setBatch(null); }} /><span>Выбрано: {selected.length}</span>{can(role, 'template') && <Button text="Назначить шаблон" disabled={!selected.length} onClick={() => openBatch('template')} />}{can(role, 'worker') && <Button text="Назначить наладчика" disabled={!selected.length} onClick={() => openBatch('worker')} />}<Button view="secondary" text="Снять выбор" disabled={!selected.length} onClick={clearContext} /></div>}
    {batch && <section className="confirmation" aria-label="Подтверждение назначения"><h2>{batch === 'template' ? 'Назначение шаблона' : 'Назначение наладчика'}</h2><p>Выбрано: {picked.length}. Доступно: {eligible.length}. Исключено: {picked.length - eligible.length}.</p><ul>{picked.map(a => <li key={a.id}>Квартира {a.number}: {reason(a, batch) || 'Доступна'}</li>)}</ul><Pick label="Новое значение" value={target} options={(batch === 'template' ? templates : workers).map(x => ({ value: x.id, label: x.name + (x.version ? ` · v${x.version}` : '') }))} onChange={setTarget} /><p>Исключённые квартиры не изменятся. Назначенное значение будет заменено у доступных квартир.</p><div className="actions"><Button text="Подтвердить назначение" disabled={!target || !eligible.length || !can(role, batch)} onClick={commit} /><Button view="secondary" text="Отмена" onClick={() => setBatch(null)} /></div></section>}
    {notice && <p role="status" className="scope">{notice}</p>}
    <section aria-label="Реестр квартир" className="table-wrap">{data.length ? <Table data={data} columns={columns} /> : <p className="empty">Квартиры не найдены. Измените фильтры.</p>}</section>
    <p className="muted">Показано {filtered.length} из {rows.filter(a => inTab(a, tab)).length} · Счётчики вкладок — до фильтрации. При смене роли, вкладки или фильтра выбор снимается.</p>
    {shownDetail && <section className="confirmation"><h2>Квартира {shownDetail.number}</h2><p>{stages[stage(shownDetail)]} · {delivery(shownDetail)}</p><p>Это краткие сведения реестра, не перенесённая карточка наладки.</p><Button view="secondary" text="Закрыть сведения" onClick={() => setDetail(null)} /></section>}
  </main>;
}
createRoot(document.getElementById('root')).render(<PopupProvider><App /></PopupProvider>);
