import { NegativeNotice } from '../notify.jsx';
import React, { useEffect, useState, useId } from 'react';
import { BodyS, BodyXS, Button, H4, Link, TextField } from '@salutejs/sdds-serv';
import { Heading } from '../users_object/common.jsx';
import '../users_object/users-object.css';
import { CabinetTable, CabinetDisclosure } from '../CabinetData.jsx';
import { RegistrySelect } from '../registry/RegistrySelect.jsx';
import { downloadBytes } from '../registry/download.ts';
import { cabinetHash } from '../cabinet-route.ts';
import { filterWorkRecords, isWorkClosed, workArchiveRoles, workColumns } from './work-records.ts';
import { workArchiveBytes } from './work-report.ts';
import { WorkDatePicker } from './WorkDatePicker.jsx';
import { StatusBadge } from '../KitStatusBadges.jsx';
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
// Дата и время по Москве одной строкой; пустое значение – подпись состояния.
function stamp(label, value, missing) {
  const text = !value
    ? missing
    : /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? value.split('-').reverse().join('.')
      : Number.isNaN(Date.parse(value))
        ? value
        : moscow.format(new Date(value));
  return (
    <BodyS as="span" className="work-stamp">
      {label}: {value ? <time dateTime={value}>{text}</time> : text}
    </BodyS>
  );
}
// Статус работы: открытая — «в работе» (синий, как бейджи комплекта), размер — StatusBadge.
const statusView = { Открыта: 'info', Выполнена: 'positive', Отклонена: 'negative' };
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
  const columns = [
    {
      id: 'number',
      label: 'Квартира',
      renderCell: (_, r) =>
        isWorkClosed(r) ? (
          <BodyS className="work-nowrap">{r.number}</BodyS>
        ) : (
          <Link
            view="accent"
            href={cabinetHash(objectId, 'apartments') + '/' + encodeURIComponent(r.rowId)}
            aria-label={'Открыть квартиру ' + r.number}
            className="work-nowrap"
          >
            {r.number}
          </Link>
        ),
    },
    {
      id: 'id',
      label: 'Работа',
      renderCell: (_, r) => (
        <div className="work-stack">
          <Button
            size="xxs"
            view="clear"
            text={r.id}
            aria-label={'Раскрыть ' + r.id + ' · квартира ' + r.number}
            aria-expanded={expanded === key(r)}
            aria-controls={expanded === key(r) ? details : undefined}
            onClick={() => setExpanded(expanded === key(r) ? '' : key(r))}
          />
          <BodyXS className="work-secondary work-nowrap">Место: {r.place || 'не указано'}</BodyXS>
        </div>
      ),
    },
    {
      id: 'mode',
      label: 'Тип',
      renderCell: (_, r) => <BodyS className="work-nowrap">{r.mode || 'Нет данных'}</BodyS>,
    },
    {
      id: 'outcome',
      label: 'Статус',
      renderCell: (_, r) => (
        <StatusBadge
          badge={{
            key: 'work',
            text: r.outcome || 'Нет данных',
            view: statusView[r.outcome] || 'default',
          }}
        />
      ),
    },
    {
      id: 'author',
      label: 'Участники',
      renderCell: (_, r) => (
        <div className="work-stack work-nowrap">
          <BodyS>Инициатор: {r.author || 'Нет данных'}</BodyS>
          <BodyXS className="work-secondary">
            Исполнитель: {r.currentWorker || 'не назначен'}
          </BodyXS>
        </div>
      ),
    },
    {
      id: 'period',
      label: 'Период, МСК',
      renderCell: (_, r) => (
        <div className="work-stack work-nowrap">
          {stamp('Начало', r.started, 'не начата')}
          {stamp('Конец', r.finished, isWorkClosed(r) ? 'нет данных' : 'не завершена')}
        </div>
      ),
    },
    {
      id: 'basis',
      label: 'Основание',
      renderCell: (_, r) => (
        <div className="work-stack work-basis-cell">
          <BodyS>{r.basis || 'Основание не указано'}</BodyS>
          {isWorkClosed(r) && (r.workList || r.outcome === 'Выполнена') && (
            <div className="work-fact" role="group" aria-label="Фактический объём">
              <BodyXS className="work-secondary">Фактический объём</BodyXS>
              <BodyS>{r.workList || 'Нет данных'}</BodyS>
            </div>
          )}
        </div>
      ),
    },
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
      <Heading
        title="Работы"
        subtitle={data ? `Работ: ${data.records.length}` : undefined}
        onRefresh={onRefresh}
        actions={
          <Button
            size="s"
            view="secondary"
            text="Скачать XLSX"
            disabled={!data || !!invalid}
            onClick={save}
          />
        }
      />
      <div className="work-filter-grid">
        <TextField
          size="s"
          label="Номер квартиры"
          labelPlacement="outer"
          value={val('apartment')}
          onChange={(e) => change('apartment', e.target.value)}
        />
        {select('type', 'Тип', external ? ['service'] : Object.keys(labels))}
        {select('outcome', 'Статус', choices('outcome'))}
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
      {!error && !data && <BodyS role="status">Загрузка архива…</BodyS>}
      {data && !invalid && (
        <>
          <div className="table-wrap">
            <CabinetTable label="Реестр работ" size="m" data={rows} columns={columns} />
          </div>
          <BodyS role="status">
            {rows.length ? 'Записей: ' + rows.length : 'Нет записей по выбранным условиям'}
          </BodyS>
          {full && (
            <section id={details} aria-label={'Подробности ' + full.id}>
              <H4 role="heading" aria-level={2}>
                {full.id} · квартира {full.number}
              </H4>
              <dl>
                {Object.entries(workColumns).map(([k, label]) => (
                  <React.Fragment key={k}>
                    <dt>{label}</dt>
                    <dd>
                      {full[k]
                        ? full[k].split('\n').map((s, i) => <BodyS key={i}>{s}</BodyS>)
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
