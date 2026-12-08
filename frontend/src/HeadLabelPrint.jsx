import React, { useRef, useState } from 'react';
import { BodyS, Button } from '@salutejs/sdds-serv';
import { headMarkingState } from './api/head-marking.mjs';
import { createHeadLabelDraft, isCurrentHeadLabelDraft } from './head-label-document.mjs';

export function HeadLabelPrint({ apartment, model, actorId, code }) {
  const frame = useRef(null);
  const [draft, setDraft] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const view = headMarkingState(model.registry, apartment, actorId, code);
  const context = {
    canWork: model.registry.technician?.work,
    actorId,
    rowId: apartment.id,
    code,
    revision: model.registry.revision,
    view,
  };
  const current = isCurrentHeadLabelDraft(draft, context);
  const blocked = model.busy || Boolean(view.reason) || !view.verified;
  if (!context.canWork) return null;
  return (
    <section aria-label={`Печать этикеток ${code}`}>
      <BodyS>
        Две одинаковые этикетки 8×6 мм: только жирный код позиции. Одна на устройство, вторая на
        слот коробки. Не закрывайте заводские обозначения, вентиляцию и органы управления.
      </BodyS>
      <Button
        text="Подготовить пару этикеток"
        disabled={blocked || current}
        onClick={() => {
          setError('');
          setLoaded(false);
          try {
            setDraft(createHeadLabelDraft(context));
          } catch (failure) {
            setDraft(null);
            setError(failure.message);
          }
        }}
      />
      {draft && !current && <BodyS>Макет устарел. Подготовьте этикетки заново.</BodyS>}
      {current && (
        <section className="confirmation" aria-label={`Макет этикеток ${code}`}>
          <BodyS>
            Квартира {apartment.number} · {code} · {view.binding.model} · S/N {view.binding.sn}
          </BodyS>
          <BodyS>
            Размер: 8 мм по ширине, 6 мм по высоте. Печатайте в масштабе 100%, без полей и
            колонтитулов. Каждая этикетка — отдельная страница. Проверьте читаемость до наклеивания.
          </BodyS>
          <iframe
            key={`${draft.rowId}:${draft.revision}:${draft.bindingToken}`}
            ref={frame}
            title={`Пара этикеток ${code}`}
            srcDoc={draft.html}
            sandbox="allow-same-origin allow-modals"
            onLoad={() => setLoaded(true)}
          />
          <div className="actions">
            <Button
              text="Печатать пару этикеток"
              disabled={blocked || !loaded}
              onClick={() => {
                if (!isCurrentHeadLabelDraft(draft, context) || blocked) return;
                setError('');
                try {
                  frame.current.contentWindow.focus();
                  frame.current.contentWindow.print();
                } catch {
                  setError('Не удалось открыть печать. Повторите попытку.');
                }
              }}
            />
            <Button
              text="Закрыть макет"
              view="secondary"
              disabled={model.busy}
              onClick={() => {
                setDraft(null);
                setLoaded(false);
                setError('');
              }}
            />
          </div>
          <BodyS>
            Результат печати неизвестен приложению. Диалог можно открыть повторно. Наклеивание
            подтверждается отдельно; этап наладки не завершается.
          </BodyS>
        </section>
      )}
      {error && <BodyS role="alert">{error}</BodyS>}
    </section>
  );
}
