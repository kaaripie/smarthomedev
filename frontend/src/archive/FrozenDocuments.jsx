import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@salutejs/sdds-serv';
import { useCabinetNotify } from '../notify.jsx';
import { downloadBlob, kitDocumentPdfBlob, sealPdfBlob } from '../assembly_finish/kit-pdf.ts';

/** Выгрузка документов снимка готовности; kind ограничивает одним документом. */
export function FrozenDocuments({ workspace, readArchive, kind: only = '' }) {
  const notify = useCabinetNotify(),
    [busy, setBusy] = useState(false),
    live = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  async function download(kind) {
    setBusy(true);
    try {
      const { objectId, rowId, actorId, role } = workspace;
      const current = await readArchive({ objectId, rowId });
      if (!live.current) return;
      if (
        current.objectId !== objectId ||
        current.rowId !== rowId ||
        current.actorId !== actorId ||
        current.role !== role
      )
        throw Error('Сессия или квартира изменилась');
      const doc = current.ready?.[kind];
      if (!doc) throw Error('Документ не сохранён');
      if (
        kind === 'document' &&
        doc.layout?.image &&
        !/^data:image\/(?:png|jpeg|webp);base64,/i.test(doc.layout.image)
      )
        throw Error('Архив не содержит встроенного изображения плана');
      const blob =
        kind === 'seal'
          ? sealPdfBlob(doc)
          : await kitDocumentPdfBlob(doc, document, new Date(current.ready.at));
      if (live.current) downloadBlob(blob, doc.fileName);
    } catch (error) {
      if (live.current) notify(error.message, { view: 'negative' });
    } finally {
      if (live.current) setBusy(false);
    }
  }
  const actions = workspace.stages.packing.allowedActions;
  return (
    <div className="actions">
      {actions.includes('downloadKit') && only !== 'seal' && (
        <Button
          size="xs"
          view="secondary"
          text="Скачать документацию"
          disabled={busy}
          onClick={() => download('document')}
        />
      )}
      {actions.includes('downloadSeal') && only !== 'document' && (
        <Button
          size="xs"
          view="secondary"
          text="Скачать PDF пломбы"
          disabled={busy}
          onClick={() => download('seal')}
        />
      )}
    </div>
  );
}
