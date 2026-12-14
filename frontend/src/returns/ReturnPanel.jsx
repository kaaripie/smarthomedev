import { NegativeNotice } from '../notify.jsx';
import React, { useEffect, useState } from 'react';
import { BodyS, Button, Checkbox, Tabs, TabItem, TextArea } from '@salutejs/sdds-serv';
import { RegistrySelect } from '../registry/RegistrySelect.jsx';
import { pauseReasons, workTypes } from './episode.ts';
import { SessionButton } from '../DangerButton.jsx';
import './return-panel.css';
const options = (names) => names.map((value) => ({ value, label: value }));
const formatAt = (at) =>
  Number.isFinite(Date.parse(at))
    ? new Date(at).toLocaleString('ru-RU', {
        timeZone: 'Europe/Moscow',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

export function ReturnPanel({ apartment, model }) {
  const [view, setView] = useState(null),
    [open, setOpen] = useState(false);
  const [basis, setBasis] = useState(''),
    [error, setError] = useState('');
  const { id } = apartment,
    { revision, objectId } = model.registry;
  const workers = model.registry.workers || [];
  const [worker, setWorker] = useState('');
  const [pauseReason, setPauseReason] = useState('');
  const [workList, setWorkList] = useState('');
  const [types, setTypes] = useState([]);
  const [tab, setTab] = useState(1);
  const update = (action, fields = {}) =>
    model.runApi((api) =>
      api.updateManualReturn({ rowId: id, expectedRevision: revision, action, ...fields }),
    );
  const read = model.readManualReturn;
  // Прежний ответ остаётся на экране, пока читается новый: секция не исчезает и не
  // появляется заново на каждой ревизии (иначе она мигала дважды после «Начать доработку»).
  useEffect(() => {
    let live = true;
    if (read)
      read({ rowId: id })
        .then((result) => {
          if (!live) return;
          if (result.rowId !== id || result.objectId !== objectId) {
            setError('Состояние комплекта изменилось. Обновите карточку.');
            return;
          }
          // Ответ другой ревизии: дождёмся чтения для текущей (эффект перезапустится).
          if (result.revision !== revision) return;
          setError('');
          setView(result);
          setWorker((current) => current || apartment.worker || '');
          setWorkList(result.active?.workList || '');
          setTypes(result.active?.workTypes || []);
        })
        .catch((failure) => {
          if (live) setError(failure.message);
        });
    return () => {
      live = false;
    };
  }, [read, revision, objectId, id, apartment.worker]);
  if (error) return <NegativeNotice text={error} />;
  if (!view) return null;
  if (view.active) {
    const { blocker } = view.active;
    return (
      <section aria-label="Доработка" className="return-panel">
        <h3>Доработка · {view.active.state}</h3>
        <BodyS>
          {view.active.id} · Передал: {view.active.author}
          {view.active.at && <> · {formatAt(view.active.at)}</>}
        </BodyS>
        <BodyS>
          Верните комплект на стенд. Результаты проверок сохранены. Для отгрузки нужны новая
          коробка, повторная упаковка и новая пломба.
        </BodyS>
        <div className="return-actions">
          {view.active.canCancel && (
            <Button
              size="s"
              view="secondary"
              text="Отменить доработку"
              disabled={model.busy}
              onClick={() => update('cancel')}
            />
          )}
          {view.active.state === 'Назначена' &&
            view.active.canPerform &&
            apartment.changeWork?.status !== 'Назначена' && (
              <Button
                size="s"
                view="accent"
                text="Начать доработку"
                disabled={model.busy || Boolean(blocker)}
                onClick={() => update('begin')}
              />
            )}
          {view.active.state === 'Пауза' && view.active.canPerform && (
            <SessionButton
              paused
              size="s"
              text="Продолжить доработку"
              disabled={model.busy || Boolean(blocker)}
              onClick={() => update('resume')}
            />
          )}
        </div>
        {view.active.canPause && (
          <div className="return-pause" role="group" aria-label="Пауза доработки">
            <div className="return-pause-select">
              <RegistrySelect
                label="Причина паузы"
                value={pauseReason}
                options={options(pauseReasons)}
                onChange={setPauseReason}
              />
            </div>
            <SessionButton
              paused={false}
              size="s"
              text="Приостановить доработку"
              disabled={!pauseReason || model.busy}
              onClick={async () => {
                if ((await update('pause', { reason: pauseReason })) !== undefined)
                  setPauseReason('');
              }}
            />
          </div>
        )}
        {view.active.state !== 'Назначена' && (
          <>
            <Tabs view="divider" size="s" index={tab} aria-label="Сведения о доработке">
              {['Основание', 'Доработка'].map((title, i) => (
                <TabItem
                  key={title}
                  size="s"
                  view="divider"
                  itemIndex={i}
                  selected={tab === i}
                  aria-selected={tab === i}
                  onIndexChange={setTab}
                  onClick={() => setTab(i)}
                >
                  {title}
                </TabItem>
              ))}
            </Tabs>
            {tab === 0 ? (
              <p>{view.active.basis}</p>
            ) : (
              <div role="tabpanel" aria-label="Доработка">
                <TextArea
                  label="Список выполненных работ"
                  aria-label="Список выполненных работ"
                  labelPlacement="outer"
                  value={workList}
                  disabled={!view.active.canPerform || view.active.state === 'Пауза'}
                  onChange={(e) => setWorkList(e.target.value)}
                />
                {workTypes.map((type) => (
                  <Checkbox
                    key={type}
                    label={type}
                    aria-label={type}
                    checked={types.includes(type)}
                    disabled={
                      !view.active.canPerform ||
                      view.active.state === 'Пауза' ||
                      (type === 'По шаблону' &&
                        view.active.workTypes.includes(type) &&
                        apartment.changeWork?.kind === 'update')
                    }
                    onChange={(e) =>
                      setTypes(
                        e.target.checked ? [...types, type] : types.filter((t) => t !== type),
                      )
                    }
                  />
                ))}
                {view.active.canPerform && (
                  <Button
                    size="s"
                    view="secondary"
                    text="Сохранить объём работ"
                    disabled={
                      model.busy ||
                      view.active.state === 'Пауза' ||
                      !workList.trim() ||
                      !types.length
                    }
                    onClick={() => update('report', { workList, workTypes: types })}
                  />
                )}
              </div>
            )}
          </>
        )}
      </section>
    );
  }
  if (!view.canReturn) return null;
  return open ? (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (!basis.trim() || !worker || model.busy) return;
        const result = await model.runApi((api) =>
          api.startManualReturn({
            rowId: id,
            expectedRevision: view.revision,
            basis: basis.trim(),
            workerId: worker,
          }),
        );
        if (result) setOpen(false);
      }}
    >
      <h3>Вернуть в работу · квартира {apartment.number}</h3>
      <p>
        До начала доработки пломба и фото сохраняются. Отгрузка недоступна, пока доработка не
        завершена или не отменена.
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
        <RegistrySelect
          label="Исполнитель доработки"
          value={worker}
          options={workers.map((p) => ({ value: p.id, label: p.name }))}
          onChange={setWorker}
        />
        <Button
          size="s"
          view="accent"
          type="submit"
          disabled={!basis.trim() || !workers.some((p) => p.id === worker) || model.busy}
        >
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
      size="s"
      view="secondary"
      text="Вернуть в работу"
      onClick={() => setOpen(true)}
      disabled={model.busy}
    />
  );
}
