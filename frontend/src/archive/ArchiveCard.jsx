import React, { useEffect, useState } from 'react';
import { Badge, Button } from '@salutejs/sdds-serv';
import { downloadBlob, kitDocumentPdfBlob, sealPdfBlob } from '../assembly_finish/kit-pdf.mjs';
import './archive.css';

const stages = [
  'Подготовка',
  'Головные устройства',
  'Устройства',
  'Проверка комплекта',
  'Упаковка',
];
const stamp = (value) => {
  if (!value) return 'Дата не сохранена';
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return 'Дата не сохранена';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow',
    dateStyle: 'medium',
    ...(value.length > 10 ? { timeStyle: 'short' } : {}),
  }).format(date);
};
function Timeline({ events }) {
  return (
    <ol>
      {events.map((event, i) => (
        <li key={i}>
          <strong>{event.text}</strong>
          <small>{stamp(event.at)}</small>
        </li>
      ))}
    </ol>
  );
}

export function ArchiveCard({ id, readArchive, revision }) {
  const [data, setData] = useState(null),
    [error, setError] = useState('');
  const [stage, setStage] = useState(0),
    [device, setDevice] = useState(null),
    [channel, setChannel] = useState(null);
  const [downloading, setDownloading] = useState(false);
  useEffect(() => {
    let active = true;
    setData(null);
    setError('');
    readArchive({ rowId: id })
      .then((view) => {
        if (active) setData(view);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id, readArchive, revision]);
  const ready = data?.ready;
  const positions = (ready?.positions || []).filter((p) => Boolean(p.head) === (stage === 1));
  const selected = positions.find((p) => p.code === device) || positions[0];
  const selectedChannel =
    selected?.channels.find((ch) => ch.index === channel) || selected?.channels[0];
  async function download(kind) {
    setError('');
    setDownloading(true);
    try {
      // Re-authorize on each download; never request document generation or append a print journal.
      const current = await readArchive({ rowId: id });
      const doc = current.ready?.[kind];
      if (!doc) throw Error('Документ не сохранён');
      if (
        kind === 'document' &&
        doc.layout?.image &&
        !/^data:image\/(?:png|jpeg|webp);base64,/i.test(doc.layout.image)
      )
        throw Error('Архив не содержит встроенного изображения плана');
      downloadBlob(
        kind === 'seal'
          ? sealPdfBlob(doc)
          : await kitDocumentPdfBlob(doc, document, new Date(current.ready.at)),
        doc.fileName,
      );
    } catch (e) {
      setError(e.message);
      setData(null);
    } finally {
      setDownloading(false);
    }
  }
  return (
    <section className="handoff-archive" aria-label="Архивный снимок">
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Загрузка архивного снимка…</p>}
      {data && (
        <>
          <header>
            <Badge
              text={data.received ? 'У жителя' : 'Снимок готовности'}
              view="positive"
              size="l"
            />
            <h2>{data.received ? 'Архив передачи' : 'Последнее готовое состояние'}</h2>
            <p>
              {data.received
                ? 'Комплект принят жителем. Изменения в кабинете запрещены.'
                : 'Сохранённый результат наладки. Действия в этом представлении не меняют комплект.'}
            </p>
            {data.responsible && <p>Ответственный при передаче: {data.responsible}</p>}
          </header>
          {!ready ? (
            <div>
              <h3>Нет снимка</h3>
              <p>
                Состав и документация на момент готовности не сохранены. Текущий шаблон не
                используется для восстановления архива.
              </p>
            </div>
          ) : (
            <>
              <div>
                <h3>Комплект завершён</h3>
                <p>
                  {ready.template} · v{ready.version} · {stamp(ready.at)} МСК
                </p>
                <p>Наладчик: {ready.worker || 'Не указан'}</p>
                {ready.document && (
                  <Button
                    size="s"
                    view="secondary"
                    text="Скачать документацию"
                    disabled={downloading}
                    onClick={() => download('document')}
                  />
                )}
              </div>
              <nav aria-label="Этапы завершённого комплекта">
                {stages.map((s, i) => (
                  <Button
                    size="s"
                    view={i === stage ? 'accent' : 'secondary'}
                    key={s}
                    type="button"
                    aria-pressed={i === stage}
                    onClick={() => {
                      setStage(i);
                      setDevice(null);
                      setChannel(null);
                    }}
                  >
                    {s}
                  </Button>
                ))}
              </nav>
              <section aria-label="Сведения этапа">
                <h3>{stages[stage]}</h3>
                {stage === 0 && (
                  <>
                    <p>Физических приборов в зафиксированном составе: {ready.positions.length}</p>
                    <ul className="archive-device-list">
                      {ready.positions.map((p) => (
                        <li key={p.code}>
                          <Button
                            size="s"
                            view="secondary"
                            type="button"
                            onClick={() => {
                              setStage(p.head ? 1 : 2);
                              setDevice(p.code);
                              setChannel(null);
                            }}
                          >
                            {p.code} · {p.name}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {(stage === 1 || stage === 2) && (
                  <>
                    {positions.length === 0 ? (
                      <p>Нет позиций в сохранённом составе.</p>
                    ) : (
                      <>
                        <div className="archive-actions">
                          {positions.map((p) => (
                            <Button
                              size="s"
                              view={p.code === selected.code ? 'accent' : 'secondary'}
                              key={p.code}
                              type="button"
                              aria-pressed={p.code === selected.code}
                              onClick={() => {
                                setDevice(p.code);
                                setChannel(null);
                              }}
                            >
                              {p.code} · {p.name}
                            </Button>
                          ))}
                        </div>
                        <p>
                          {selected.name} · {selected.room || 'Комната не указана'}
                          {selected.parent && ' · Головное устройство: ' + selected.parent}
                        </p>
                        {selected.channels.length > 0 && (
                          <>
                            <div className="archive-actions">
                              {selected.channels.map((c) => (
                                <Button
                                  size="s"
                                  view={c.index === selectedChannel?.index ? 'accent' : 'secondary'}
                                  key={c.index}
                                  type="button"
                                  aria-pressed={c.index === selectedChannel?.index}
                                  onClick={() => setChannel(c.index)}
                                >
                                  Канал {c.index}
                                </Button>
                              ))}
                            </div>
                            <p>
                              {selectedChannel.name} ·{' '}
                              {selectedChannel.room || 'Комната не указана'}
                            </p>
                          </>
                        )}
                      </>
                    )}
                  </>
                )}
                {stage === 3 &&
                  (ready.productionHistory.length ? (
                    <Timeline events={ready.productionHistory} />
                  ) : (
                    <p>
                      Комплект завершён. Детальные записи проверок в этом представлении не доступны.
                    </p>
                  ))}
                {stage === 4 && (
                  <>
                    {ready.seal ? (
                      <Button
                        view="secondary"
                        size="s"
                        text="Скачать PDF пломбы"
                        disabled={downloading}
                        onClick={() => download('seal')}
                      />
                    ) : (
                      <p>Файл пломбы не сохранён.</p>
                    )}
                  </>
                )}
              </section>
            </>
          )}
          <section>
            <h3>История передачи</h3>
            {data.events.length ? (
              <Timeline events={data.events} />
            ) : (
              <p>События передачи не сохранены.</p>
            )}
          </section>
        </>
      )}
    </section>
  );
}
