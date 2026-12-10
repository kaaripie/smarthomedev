import { NegativeNotice } from '../notify.jsx';
import React, { useEffect, useState, useId } from 'react';
import { BodyS, Button, H3, TextField } from '@salutejs/sdds-serv';
import { CabinetTable, CabinetDisclosure } from '../CabinetData.jsx';
import { RegistrySelect } from '../registry/RegistrySelect.jsx';
import { downloadBytes } from '../registry/download.mjs';
import { cabinetHash } from '../cabinet-route.mjs';
import { filterWorkRecords, workArchiveRoles, workColumns } from './work-records.mjs';
import { workArchiveBytes } from './work-report.mjs';
import { WorkDatePicker } from './WorkDatePicker.jsx';
import './work-grid.css';

function query() {
  return new URLSearchParams(location.hash.split('?')[1] || '');
}
const labels = { service: 'Сервис', rework: 'Доработка' };
const moscow = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});
function stamp(value) {
  if (!value) return 'Нет данных';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.split('-').reverse().join('.');
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const [day, clock] = moscow.format(date).split(', ');
  return (
    <time dateTime={value}>
      {day}
      <small>{clock} МСК</small>
    </time>
  );
}
export function WorkArchivePage({ api, identity, objectId, onRefresh }) {
  const [params, setParams] = useState(query),
    [data, setData] = useState(null),
    [error, setError] = useState(''),
    [expanded, setExpanded] = useState('');
  const details = useId(),
    role = identity.role,
    external = role === 'dev';
  useEffect(() => {
    const sync = () => {
      setParams(query());
      setExpanded('');
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  useEffect(() => {
    let live = true;
    setData(null);
    setError('');
    api.getWorkArchive({ objectId }).then(
      (d) => {
        if (live) setData(d);
      },
      (e) => {
        if (live) setError(e.message || 'Архив недоступен');
      },
    );
    return () => {
      live = false;
    };
  }, [api, objectId, identity.actorId, role]);
  const val = (k) => params.get(k) || '';
  function change(k, v) {
    const p = new URLSearchParams(params);
    if (v && v !== 'all') p.set(k, v);
    else p.delete(k);
    if (k === 'apartment') p.delete('row');
    if (external) p.set('type', 'service');
    const suffix = p.toString();
    history.pushState(null, '', cabinetHash(objectId, 'works') + (suffix ? '?' + suffix : ''));
    setParams(p);
    setExpanded('');
  }
  const type = external ? 'service' : val('type');
  const f = {
    mode: labels[type] || '',
    author: val('author'),
    outcome: val('outcome'),
    from: val('from'),
    to: val('to'),
    types: val('workType'),
  };
  const rows = filterWorkRecords(data?.records || [], f).filter(
    (r) =>
      (!val('row') || val('row') === r.rowId) &&
      (!val('apartment') || r.number.includes(val('apartment'))),
  );
  const invalid = f.from && f.to && f.from > f.to;
  const key = (r) => JSON.stringify([r.rowId, r.mode, r.id]);
  const full = rows.find((r) => key(r) === expanded);
  function select(k, label, choices) {
    return (
      <RegistrySelect
        compact
        showLabel
        label={label}
        value={(k === 'type' ? type : val(k)) || 'all'}
        disabled={external && k === 'type'}
        options={[
          ...(external && k === 'type' ? [] : [{ value: 'all', label: label + ': все' }]),
          ...choices.map((v) => ({ value: v, label: k === 'type' ? labels[v] : v })),
        ]}
        onChange={(v) => change(k, v)}
      />
    );
  }
  const choices = (k) =>
    [
      ...new Set(
        (data?.records || [])
          .flatMap((r) => (k === 'types' ? r.types.split(', ') : [r[k]]))
          .filter(Boolean),
      ),
    ].sort();
  const col = (id, label) => ({ id, label, renderCell: (_, r) => r[id] || 'Нет данных' });
  const columns = [
    {
      id: 'number',
      label: 'Квартира',
      renderCell: (_, r) => (
        <Button
          size="xxs"
          view="clear"
          text={r.number}
          aria-label={'Раскрыть ' + r.id + ' · квартира ' + r.number}
          aria-expanded={expanded === key(r)}
          aria-controls={expanded === key(r) ? details : undefined}
          onClick={() => setExpanded(expanded === key(r) ? '' : key(r))}
        />
      ),
    },
    col('mode', 'Тип'),
    col('basis', 'Основание'),
    {
      id: 'author',
      label: 'Участники',
      renderCell: (_, r) => (
        <div>
          Инициатор: {r.author || 'Нет данных'}
          <small>Исполнитель: {r.currentWorker || 'Нет данных'}</small>
        </div>
      ),
    },
    { id: 'started', label: 'Начало', renderCell: (_, r) => stamp(r.started) },
    { id: 'finished', label: 'Конец', renderCell: (_, r) => stamp(r.finished) },
    col('workList', 'Объём работ'),
    col('types', 'Вид работ'),
    col('outcome', 'Итог'),
  ];
  function save() {
    try {
      downloadBytes('Архив работ.xlsx', workArchiveBytes(rows));
    } catch {
      setError('Не удалось сохранить выгрузку');
    }
  }
  return (
    <section className="work-archive" aria-label="Архив работ">
      <header className="page-heading">
        <H3 as="h1">Работы</H3>
        <div className="actions">
          <Button size="s" view="secondary" text="Обновить данные" onClick={onRefresh} />
          <Button
            size="s"
            view="secondary"
            text="Скачать XLSX"
            disabled={!data || !!invalid}
            onClick={save}
          />
        </div>
      </header>
      <div className="work-filter-grid">
        <TextField
          size="s"
          label="Номер квартиры"
          labelPlacement="outer"
          value={val('apartment')}
          onChange={(e) => change('apartment', e.target.value)}
        />
        {select('type', 'Тип', external ? ['service'] : Object.keys(labels))}
        {select('outcome', 'Итог', choices('outcome'))}
        {['from', 'to'].map((k) => (
          <WorkDatePicker
            key={k}
            label={k === 'from' ? 'Дата перевода с' : 'Дата перевода по'}
            value={val(k)}
            onChange={(value) => change(k, value)}
          />
        ))}
      </div>
      <CabinetDisclosure title="Дополнительные фильтры">
        <div className="work-filter-grid work-filter-extra">
          {select('author', 'Инициатор', choices('author'))}
          {select('workType', 'Вид работ', choices('types'))}
        </div>
      </CabinetDisclosure>
      {error && <NegativeNotice text={error} />}
      {invalid && <NegativeNotice text="Дата окончания раньше даты начала" />}
      {!error && !data && <p role="status">Загрузка архива…</p>}
      {data && !invalid && (
        <>
          <div className="table-wrap">
            <CabinetTable label="Реестр работ" size="s" data={rows} columns={columns} />
          </div>
          <BodyS role="status">
            {rows.length ? 'Записей: ' + rows.length : 'Нет записей по выбранным условиям'}
          </BodyS>
          {full && (
            <section id={details} aria-label={'Подробности ' + full.id}>
              <h2>
                {full.id} · квартира {full.number}
              </h2>
              <dl>
                {Object.entries(workColumns).map(([k, label]) => (
                  <React.Fragment key={k}>
                    <dt>{label}</dt>
                    <dd>
                      {full[k]
                        ? full[k].split('\n').map((s, i) => <div key={i}>{s}</div>)
                        : 'Нет данных'}
                    </dd>
                  </React.Fragment>
                ))}
              </dl>
            </section>
          )}
        </>
      )}
    </section>
  );
}

export function WorkArchiveLink({ model, role, row }) {
  const [count, setCount] = useState(null);
  const allowed = workArchiveRoles.includes(role);
  useEffect(() => {
    let live = true;
    setCount(null);
    if (allowed)
      model.api.getWorkArchive({ rowId: row.id }).then(
        (d) => {
          if (live) setCount(d.records.length);
        },
        () => {
          if (live) setCount(null);
        },
      );
    return () => {
      live = false;
    };
  }, [model.api, model.registry.revision, row.id, allowed, role]);
  if (!allowed || !count) return null;
  const p = new URLSearchParams({ apartment: row.number, row: row.id });
  if (role === 'dev') p.set('type', 'service');
  return <a href={cabinetHash(model.object.id, 'works') + '?' + p}>Работы: {count}</a>;
}
