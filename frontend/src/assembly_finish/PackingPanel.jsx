import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BodyS, Button, Checkbox } from '@salutejs/sdds-serv';
import { catalogV812, model as catalogModel, typeName } from '../template_editor/catalog.mjs';
import { physicalChannels } from '../template_editor/compatibility.mjs';
import { LABELS } from './packing.mjs';
import { downloadBlob, kitDocumentPdfBlob, openBlob, paintSeal, sealPdfBlob } from './kit-pdf.mjs';
import { makeThumb } from './photo-thumb.mjs';
import { Blockers, commandBase, finishView, Reason, Stamp } from './ui-common.jsx';

const cat = catalogV812();

/** Миниатюра читается через API ЛК; object URL отзывается при смене ссылки и размонтировании. */
function PhotoThumb({ item, title, model, rowId }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState('');
  const ref = item?.ref || '';
  useEffect(() => {
    let alive = true;
    let made = '';
    setUrl('');
    setFailed('');
    if (ref && model.query)
      model
        .query((api) => api.getPackingPhoto({ rowId, ref, variant: 'thumb' }))
        .then((blob) => {
          if (!alive || !blob) return;
          made = URL.createObjectURL(blob);
          setUrl(made);
        })
        .catch((e) => alive && setFailed(e?.message || 'Фото недоступно'));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [ref, rowId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!item) return <span>Фото нет</span>;
  if (failed) return <span title={failed}>Фото сохранено, просмотр недоступен</span>;
  return url ? <img src={url} alt={'Фото: ' + title} /> : <span>Фото сохранено</span>;
}

function PhotoCard({ ctx, kind, code, title, sub }) {
  const { view, model, upload } = ctx;
  const photos = view.packing.photos;
  const item = kind === 'devices' ? photos.devices[code] : photos[kind];
  const win = view.packing.windows[kind];
  const input = useRef(null);
  return (
    <div className={'pack-photo' + (item ? ' has' : '')}>
      <div className="pack-photo-view">
        <PhotoThumb item={item} title={title} model={model} rowId={ctx.rowId} />
      </div>
      <div className="pack-photo-info">
        <b>{title}</b>
        {sub && <small>{sub}</small>}
        {item && (
          <>
            <small>
              Загрузил:{' '}
              <Stamp registry={model.registry} item={{ by: item.by, at: item.uploadedAt }} />
            </small>
            <small>Снято: {new Date(item.takenAt).toLocaleString('ru-RU')}</small>
          </>
        )}
        {win.open ? (
          <>
            <input
              ref={input}
              className="vh"
              type="file"
              accept="image/*"
              tabIndex={-1}
              disabled={model.busy}
              aria-label={(item ? 'Заменить фото: ' : 'Выбрать фото: ') + title}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                // Во время текущей операции выбор недоступен (иначе run молча отбросит файл).
                if (file && !model.busy) upload(kind, code, file);
              }}
            />
            <Button
              text={item ? 'Заменить фото' : 'Выбрать фото'}
              view="secondary"
              size="m"
              disabled={model.busy}
              onClick={() => input.current?.click()}
            />
          </>
        ) : (
          !item && <small className="muted">{win.why}</small>
        )}
      </div>
    </div>
  );
}

function PhotoBlock({ ctx, kind, num, title, hint, children }) {
  const p = ctx.view.packing;
  const done =
    kind === 'devices'
      ? p.positions.every((x) => Boolean(p.photos.devices[x.code]))
      : Boolean(p.photos[kind]);
  const open = p.windows[kind].open;
  return (
    <div className="packing-material pack-photo-block">
      <h3>
        {num}. {title}{' '}
        <span className={'badge' + (done ? ' green' : open ? ' blue' : '')}>
          {done ? 'есть' : open ? 'нужно сейчас' : 'ожидает этапа'}
        </span>
      </h3>
      <p className="muted">{hint}</p>
      <div className="pack-photos">{children}</div>
    </div>
  );
}

function PackCheck({ ctx, k }) {
  const { view, model, setCheck } = ctx;
  const checked = Boolean(view.packing.checks[k]);
  return (
    <div className="flow-check">
      <Checkbox
        label={LABELS[k]}
        checked={checked}
        disabled={model.busy || !view.packing.enabled[k]}
        onChange={() => setCheck(k, !checked)}
      />
      {checked && <Stamp registry={model.registry} item={view.packing.checks[k]} />}
    </div>
  );
}

const positionSub = (p) => {
  const n = physicalChannels(cat, p);
  return typeName(cat, p) + (n > 1 ? ' · логических устройств: ' + n : '');
};

/**
 * Шаг «Упаковка» (UC-10): две колонки, как flowPackingPanelV77. Бинарь фото — в отдельном
 * хранилище (IndexedDB в демо), в состояние квартиры уходит только ref. PDF строятся по данным
 * проекции; команда фиксирует факт с signature, иначе файл не выдаётся.
 */
export function PackingPanel({ apartment, model, actorId, role, flow }) {
  const view = finishView(model, apartment, actorId, flow);
  const [message, setMessage] = useState('');
  const docCache = useRef(null);
  const sealKey = view.packing?.seal ? JSON.stringify(view.packing.seal) : '';
  const sealUrl = useMemo(() => {
    if (!sealKey || typeof document === 'undefined') return '';
    return paintSeal(JSON.parse(sealKey)).toDataURL('image/png');
  }, [sealKey]);
  if (!view.packing) return <Reason text={view.reason} />;
  if (view.packing.versionWait) return <Reason text={view.packing.versionWait} />;
  const p = view.packing;
  const active = p.active;
  const base = () => ({ ...commandBase({ role, actorId, apartment, model, view }) });
  const ctx = {
    view,
    model,
    setCheck: (key, value) => model.runApi((api) => api.setPackingCheck({ ...base(), key, value })),
    rowId: apartment.id,
    // Бинарь уходит на сервер ЛК (stage), затем привязывается командой с ревизией (attach).
    upload: async (kind, code, file) => {
      setMessage('');
      await model.runApi(async (api) => {
        const thumb = await makeThumb(file);
        const staged = await api.stagePackingPhoto({
          ...base(),
          kind,
          code,
          file,
          thumb,
          takenAt: file.lastModified,
        });
        return api.attachPackingPhoto({ ...base(), kind, code, uploadId: staged.uploadId });
      });
    },
  };
  async function buildDocument() {
    setMessage('');
    const signature = p.signature;
    try {
      const blob = await kitDocumentPdfBlob(p.document);
      const out = await model.runApi((api) => api.buildKitDocument({ ...base(), signature }));
      if (!out) return;
      docCache.current = { signature, layout: p.document.layout.revision, blob };
      downloadBlob(blob, p.document.fileName);
    } catch (e) {
      setMessage('PDF не сформирован: ' + (e?.message || ''));
    }
  }
  async function openDocument() {
    const tab = window.open('', '_blank');
    if (!tab) return setMessage('Разрешите открытие PDF в новой вкладке');
    try {
      const cached = docCache.current;
      const blob =
        cached?.signature === p.signature && cached.layout === p.document.layout.revision
          ? cached.blob
          : await kitDocumentPdfBlob(p.document);
      openBlob(tab, blob);
    } catch (e) {
      tab.close();
      setMessage(e?.message || 'PDF не открыт');
    }
  }
  async function downloadSeal() {
    setMessage('');
    const signature = p.signature;
    try {
      const blob = sealPdfBlob(p.seal);
      const out = await model.runApi((api) => api.downloadSealPdf({ ...base(), signature }));
      if (!out) return;
      downloadBlob(blob, p.seal.fileName);
    } catch (e) {
      setMessage('PDF пломбы не сформирован: ' + (e?.message || ''));
    }
  }
  function openSeal() {
    const tab = window.open('', '_blank');
    if (!tab) return setMessage('Разрешите открытие PDF в новой вкладке');
    openBlob(tab, sealPdfBlob(p.seal));
  }
  const docs = p.ready.document;
  const sealDone = p.ready.sealPdf;
  const rb = p.returnBox;
  return (
    <>
      {!(model.browsingStep && view.reason?.startsWith('Сначала подтвердите шаг')) && (
        <Reason text={view.reason} />
      )}
      {message && (
        <BodyS role="alert" className="finish-reason">
          {message}
        </BodyS>
      )}
      {rb.active && (
        <section className="finish-card return-box" aria-label="Возврат в работу">
          <h2>Возврат в работу</h2>
          <p className="muted">
            Прежняя упаковка и пломба сброшены. Используйте новую коробку; старую пломбу не
            заклеивайте.
          </p>
          <Checkbox
            label="Взята новая коробка; прежняя коробка и пломба выведены из использования"
            checked={rb.newBox}
            disabled={model.busy || !active}
            onChange={() =>
              model.runApi((api) => api.setReturnNewBox({ ...base(), value: !rb.newBox }))
            }
          />
        </section>
      )}
      <div className="two packing-layout">
        <section className="finish-card" aria-label="Перенос со стенда и вложения">
          <h2>Перенос со стенда и вложения</h2>
          {rb.changeWarning && (
            <p className="notice warn">
              Используйте новую коробку и новую пломбу. Старую пломбу не заклеивать.
            </p>
          )}
          <p>В коробке: {p.positions.length} физических приборов.</p>
          <PhotoBlock
            ctx={ctx}
            kind="devices"
            num={1}
            title="Фото каждого устройства"
            hint="Сфотографируйте каждый прибор на стенде до переноса в коробку: код и маркировка должны быть читаемы."
          >
            {p.positions.map((x) => (
              <PhotoCard
                key={x.code}
                ctx={ctx}
                kind="devices"
                code={x.code}
                title={x.code + ' · ' + (catalogModel(cat, x.model)?.name || x.model)}
                sub={positionSub(x)}
              />
            ))}
          </PhotoBlock>
          <PackCheck ctx={ctx} k="pack0" />
          <div className="packing-material">
            <h3>Документ квартиры</h3>
            <p className="muted">
              Реквизиты и сборщик, физический состав, схема, коды и модели, краткий порядок сверки.
            </p>
            <div className="actions">
              <Button
                text={docs ? 'Сформировать PDF повторно' : 'Сформировать PDF'}
                view="secondary"
                size="m"
                disabled={model.busy || !active}
                onClick={buildDocument}
              />
              {docs && (
                <Button
                  size="m"
                  text="Открыть PDF / печать"
                  view="secondary"
                  onClick={openDocument}
                />
              )}
            </div>
            <small>
              {docs
                ? 'PDF сформирован. Откройте его и распечатайте штатной командой просмотра PDF. Затем вложите листы и подтвердите ниже.'
                : 'Сначала сформируйте PDF. Формирование не подтверждает печать и вложение.'}
            </small>
            <PackCheck ctx={ctx} k="pack1" />
          </div>
          <PhotoBlock
            ctx={ctx}
            kind="box"
            num={2}
            title="Фото открытой коробки"
            hint="В кадре — открытая коробка: все приборы и документ квартиры лежат внутри. Снимайте до закрытия коробки."
          >
            <PhotoCard
              ctx={ctx}
              kind="box"
              code=""
              title="Открытая коробка с устройствами и документом"
              sub={'KIT-' + apartment.number}
            />
          </PhotoBlock>
          <PackCheck ctx={ctx} k="pack3" />
        </section>
        <section className="finish-card" aria-label="Пломба комплекта">
          <h2>Пломба комплекта</h2>
          {sealUrl && <img className="packing-seal" src={sealUrl} alt={p.seal.alt} />}
          <p className="muted">
            Изображение сформировано автоматически. Отправка на отдельный принтер не предусмотрена:
            используйте штатную печать PDF.
          </p>
          <div className="packing-material seal-output">
            <h3>PDF пломбы для печати</h3>
            <div className="actions">
              <Button
                text={sealDone ? 'Скачать PDF повторно' : 'Скачать PDF'}
                view="secondary"
                size="m"
                disabled={model.busy || !active}
                onClick={downloadSeal}
              />
              {sealDone && (
                <Button
                  text="Открыть PDF / печать"
                  view="secondary"
                  size="m"
                  disabled={model.busy || !active}
                  onClick={openSeal}
                />
              )}
            </div>
            <small>
              {sealDone
                ? 'PDF скачан. Откройте его и распечатайте штатной командой просмотра PDF, затем подтвердите ниже.'
                : active
                  ? 'Сначала скачайте PDF. Скачивание не подтверждает печать и наклеивание.'
                  : 'Доступно только на этапе выполнения работ.'}
            </small>
          </div>
          <PackCheck ctx={ctx} k="sealreceived" />
          <PackCheck ctx={ctx} k="sealglue" />
          <PhotoBlock
            ctx={ctx}
            kind="sealed"
            num={3}
            title="Фото пломбированной коробки"
            hint="Снимите закрытую коробку так, чтобы пломба с адресом и кодом была читаема. Фото делается после наклеивания пломбы."
          >
            <PhotoCard
              ctx={ctx}
              kind="sealed"
              code=""
              title="Коробка с наклеенной пломбой"
              sub={'KIT-' + apartment.number}
            />
          </PhotoBlock>
        </section>
      </div>
      <Blockers blockers={p.blockers} done={Boolean(p.done) || view.sealed} />
    </>
  );
}
