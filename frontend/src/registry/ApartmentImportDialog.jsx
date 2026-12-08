import React, { useRef, useState } from 'react';
import { Badge, BodyS, Button, Checkbox, H5 } from '@salutejs/sdds-serv';
import { RegistryModal } from './RegistryModal.jsx';
import {
  IMPORT_ACCEPT,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_TEMPLATE_FILENAME,
  importCounts,
  importRowsFromSheet,
  importTemplateSheets,
  texts,
} from './apartment-rules.mjs';
import { xlsxRows } from './xlsx-read.mjs';
import { xlsxBytes } from './xlsx.mjs';
import { downloadBytes } from './download.mjs';

function Result({ item }) {
  if (item.status === 'new') return <Badge text="Новая" view="positive" size="s" />;
  if (item.status === 'exists')
    return (
      <>
        <Badge text="Уже существует" view="default" size="s" />
        <small>Не изменится</small>
      </>
    );
  return (
    <>
      <Badge text="Ошибка" view="negative" size="s" />
      <small>{item.error}</small>
    </>
  );
}

// «Импортировать список квартир» (UC-02, v8.12 openApartmentImport → readApartmentFile →
// showApartmentImportPreview → confirmApartmentImport). Книга читается в браузере,
// классификация строк и создание — на сервере ЛК.
export function ApartmentImportDialog({
  role,
  objectLabel,
  query,
  run,
  error,
  toast,
  onClose,
  onDone,
  save = downloadBytes,
}) {
  const [state, setState] = useState({ phase: 'idle' });
  const session = useRef(0);
  async function read(event) {
    const file = event.target.files?.[0];
    // Сбрасываем значение поля: тот же .xlsx можно выбрать повторно (например, после
    // конфликта), а поле не показывает имя отвергнутого файла рядом с предпросмотром другого.
    event.target.value = '';
    if (!file) return;
    // Как в v8.12: не-.xlsx и файл больше 10 МБ отклоняются тостом, а ранее проверенный
    // предпросмотр (с именем своего файла) остаётся без изменений.
    if (!file.name.toLowerCase().endsWith('.xlsx')) return toast(texts.notXlsx);
    if (file.size > IMPORT_MAX_FILE_BYTES) return toast(texts.tooBig);
    const ticket = ++session.current;
    setState({ phase: 'reading' });
    try {
      const rows = importRowsFromSheet(await xlsxRows(await file.arrayBuffer()));
      const preview = await query((api) =>
        api.previewApartmentImport({ role, fileName: file.name, rows }),
      );
      if (ticket !== session.current) return;
      setState({
        phase: 'preview',
        fileName: preview.fileName,
        revision: preview.revision,
        items: preview.items.map((item) => ({ ...item })),
      });
    } catch (e) {
      if (ticket !== session.current) return;
      setState({ phase: 'failed', message: e.message || texts.unreadable });
    }
  }
  function toggle(index) {
    setState((value) => ({
      ...value,
      items: value.items.map((item, i) =>
        i === index ? { ...item, selected: !item.selected } : item,
      ),
    }));
  }
  async function confirm() {
    const selected = state.items.filter((item) => item.selected && item.status === 'new');
    if (!selected.length) return toast(texts.selectNew);
    const ticket = session.current;
    const result = await run(async (api) => {
      try {
        return await api.commitApartmentImport({
          role,
          fileName: state.fileName,
          rows: selected,
          expectedRevision: state.revision,
        });
      } catch (e) {
        // Устаревший предпросмотр нельзя отправить повторно: нужен новый выбор файла.
        if (ticket === session.current && (e.code === 'CONFLICT' || e.outcomeUnknown)) {
          session.current++;
          setState({ phase: 'idle' });
        }
        throw e;
      }
    });
    if (result) onDone(result.message);
  }
  function template() {
    save(IMPORT_TEMPLATE_FILENAME, xlsxBytes(importTemplateSheets()));
    toast(texts.templateSaved);
  }
  const counts = state.phase === 'preview' ? importCounts(state.items) : null;
  return (
    <RegistryModal
      id="registry-import-apartments"
      title="Импортировать список квартир"
      wide
      onClose={() => {
        session.current++;
        onClose();
      }}
      footer={
        <>
          <Button view="secondary" text="Закрыть" onClick={onClose} />
          {counts && (
            <Button
              view="default"
              text="Импортировать выбранные"
              disabled={!counts.new}
              onClick={confirm}
            />
          )}
        </>
      }
    >
      <div className="registry-modal-row">
        <BodyS className="muted">{objectLabel}</BodyS>
        <Button size="s" view="secondary" text="Скачать шаблон импорта" onClick={template} />
      </div>
      <label className="registry-field">
        <span className="field-label">Список квартир</span>
        <input
          className="registry-file"
          type="file"
          accept={IMPORT_ACCEPT}
          aria-label="Список квартир"
          onChange={read}
        />
        <small className="muted">
          Формат .xlsx. Считывается первый лист книги; номер квартиры сохраняется как текст.
        </small>
      </label>
      <div aria-live="polite">
        {state.phase === 'reading' && <p className="muted">Проверка файла…</p>}
        {state.phase === 'failed' && (
          <div role="alert" className="registry-notice-warn">
            {state.message}
          </div>
        )}
        {error && (
          <div role="alert" className="registry-notice-warn">
            {error}
          </div>
        )}
        {counts && (
          <section aria-label="Результаты проверки">
            <H5 role="heading" aria-level={3}>
              Результаты проверки
            </H5>
            <p>
              {state.fileName} · новых: {counts.new} · существующих: {counts.exists} · с ошибками:{' '}
              {counts.error}
            </p>
            <div className="registry-import-table">
              <table>
                <thead>
                  <tr>
                    <th aria-label="Выбор" />
                    <th>СТРОКА</th>
                    <th>КВАРТИРА</th>
                    <th>ЭТАЖ</th>
                    <th>СЕКЦИЯ</th>
                    <th>ДОПОЛНИТЕЛЬНО</th>
                    <th>РЕЗУЛЬТАТ</th>
                  </tr>
                </thead>
                <tbody>
                  {state.items.map((item, index) => (
                    <tr key={`${item.line}-${index}`}>
                      <td>
                        <Checkbox
                          aria-label={`Импортировать строку ${item.line}`}
                          checked={item.selected}
                          disabled={item.status !== 'new'}
                          onChange={() => toggle(index)}
                        />
                      </td>
                      <td>{item.line}</td>
                      <td>{item.number}</td>
                      <td>{item.floor}</td>
                      <td>{item.section}</td>
                      <td>{item.extra}</td>
                      <td className="registry-import-result">
                        <Result item={item} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted">
              Создаются только выбранные новые квартиры. Существующие статусы, шаблоны и исполнители
              не перезаписываются.
            </p>
          </section>
        )}
      </div>
    </RegistryModal>
  );
}
