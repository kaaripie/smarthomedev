import React, { useEffect, useState } from 'react';
import { Button, TextArea } from '@salutejs/sdds-serv';

export function ReturnPanel({ apartment, model }) {
  const [view, setView] = useState(null),
    [open, setOpen] = useState(false);
  const [basis, setBasis] = useState(''),
    [error, setError] = useState('');
  const { id } = apartment,
    { revision, objectId } = model.registry;
  const read = model.readManualReturn;
  useEffect(() => {
    let live = true;
    setView(null);
    setOpen(false);
    setBasis('');
    setError('');
    if (read)
      read({ rowId: id })
        .then((result) => {
          if (!live) return;
          if (result.rowId !== id || result.objectId !== objectId || result.revision !== revision)
            return setError('Состояние комплекта изменилось. Обновите карточку.');
          setView(result);
        })
        .catch((failure) => {
          if (live) setError(failure.message);
        });
    return () => {
      live = false;
    };
  }, [read, revision, objectId, id]);
  if (error) return <p role="alert">{error}</p>;
  if (!view) return null;
  if (view.active)
    return (
      <section aria-label="Доработка">
        <h3>Доработка · {view.active.state}</h3>
        <p>
          {view.active.id} · Передал: {view.active.author}. Основание: {view.active.basis}
        </p>
        <p>
          Верните комплект на стенд. Результаты проверок сохранены. Для отгрузки нужны новая
          коробка, повторная упаковка и новая пломба.
        </p>
      </section>
    );
  if (!view.canReturn) return null;
  return open ? (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (!basis.trim() || model.busy) return;
        const result = await model.runApi((api) =>
          api.startManualReturn({
            rowId: id,
            expectedRevision: view.revision,
            basis: basis.trim(),
          }),
        );
        if (result) setOpen(false);
      }}
    >
      <h3>Вернуть в работу · квартира {apartment.number}</h3>
      <p>
        Статус «Собран» сохранится. Отгрузка станет недоступна до повторной упаковки и
        пломбирования.
      </p>
      <TextArea
        label="Основание возврата"
        aria-label="Основание возврата"
        labelPlacement="outer"
        rows={3}
        required
        autoFocus
        value={basis}
        onChange={(e) => setBasis(e.target.value)}
      />
      <div>
        <Button size="s" view="accent" type="submit" disabled={!basis.trim() || model.busy}>
          Подтвердить возврат
        </Button>{' '}
        <Button
          size="s"
          view="secondary"
          type="button"
          disabled={model.busy}
          onClick={() => {
            setOpen(false);
            setBasis('');
          }}
        >
          Отмена
        </Button>
      </div>
    </form>
  ) : (
    <Button
      view="secondary"
      text="Вернуть в работу"
      onClick={() => setOpen(true)}
      disabled={model.busy}
    />
  );
}
