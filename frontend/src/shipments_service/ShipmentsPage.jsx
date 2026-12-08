// Страница «Отгрузки» (UC-17). Эталон – прототип v8.12: shipments(), openShipmentForm,
// confirmShipment, finishShipment, showShipmentChanged. Все данные и решения – только через
// операции API ЛК (listShipmentCandidates, listShipments, checkShipment, createShipment);
// компонент не обращается к УД и не вычисляет готовность сам – показывает ответ сервера.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, BodyS, BodyXS, Button, Checkbox, H3, H4, Modal } from '@salutejs/sdds-serv';
import {
  SHIPMENT_BASIS_MAX,
  canCreateShipment,
  canViewShipments,
  shipmentTexts,
  validateShipmentDraft,
} from './shipment-rules.mjs';
import './shipments.css';

const pad = (value) => String(value).padStart(2, '0');
export const localToday = (date = new Date()) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const itemLabel = (item) =>
  `${item.number}, секция ${item.section || 1}${item.extra ? `, ${item.extra}` : ''}`;
const aptMeta = (item) =>
  `${item.floor != null ? `Этаж ${item.floor}, секция ${item.section}` : `секция ${item.section}`}${
    item.extra ? `, ${item.extra}` : ''
  }`;

let keySequence = 0;
const newIdempotencyKey = () =>
  globalThis.crypto?.randomUUID?.() || `ship-${Date.now()}-${++keySequence}`;

function KitBadge() {
  return <Badge text="Собран" view="positive" appearance="transparent" size="s" />;
}

function ShipmentModal({ id, title, children, footer, onClose }) {
  return (
    <Modal id={id} opened withBlur closeOnEsc closeOnOverlayClick={false} onClose={onClose}>
      <section
        className="shipments-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
      >
        <H4 id={`${id}-title`} role="heading" aria-level={2}>
          {title}
        </H4>
        <div className="shipments-modal-body">{children}</div>
        <div className="shipments-modal-footer">{footer}</div>
      </section>
    </Modal>
  );
}

export function ShipmentsPage({
  api,
  role,
  actorId,
  objectId,
  objectName,
  initialSelection = [],
  onSelectionChange,
  today = localToday,
}) {
  const writable = canCreateShipment(role);
  const visible = canViewShipments(role);
  const [candidates, setCandidates] = useState([]);
  const [history, setHistory] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [picked, setPicked] = useState(() => [...new Set(initialSelection)]);
  const [draft, setDraft] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [busy, setBusyState] = useState(false);
  // Синхронный замок: состояние React обновляется асинхронно, второй клик не должен уйти.
  const lock = useRef(false);
  const setBusy = (value) => {
    lock.current = value;
    setBusyState(value);
  };
  const [toast, setToast] = useState('');
  const toastTimer = useRef(null);
  const allBox = useRef(null);

  const notify = useCallback((text) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 4000);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const reload = useCallback(async () => {
    if (!visible) return;
    try {
      const [ready, shipped] = await Promise.all([
        writable ? api.listShipmentCandidates({ role, actorId, objectId }) : { items: [] },
        api.listShipments({ role, actorId, objectId }),
      ]);
      setCandidates(ready.items);
      setHistory(shipped.items);
      setLoadError('');
    } catch (error) {
      setLoadError(error.message || 'Не удалось загрузить отгрузки');
    } finally {
      setLoaded(true);
    }
  }, [api, role, actorId, objectId, visible, writable]);
  useEffect(() => {
    reload();
  }, [reload]);

  // Выбор живёт на клиенте и на каждом рендере фильтруется по доступным комплектам.
  const selectable = useMemo(
    () => new Set(candidates.filter((item) => item.selectable).map((item) => item.apartmentId)),
    [candidates],
  );
  const selection = loaded ? picked.filter((id) => selectable.has(id)) : picked;
  const selectedCount = selection.length;
  const allSelected = selectable.size > 0 && selectedCount === selectable.size;
  useEffect(() => {
    if (allBox.current) allBox.current.indeterminate = selectedCount > 0 && !allSelected;
  });
  function updateSelection(next) {
    setPicked(next);
    onSelectionChange?.(next);
  }
  function toggle(id) {
    updateSelection(
      selection.includes(id) ? selection.filter((x) => x !== id) : [...selection, id],
    );
  }
  function toggleAll() {
    updateSelection(allSelected ? [] : [...selectable]);
  }

  async function failure(error, ids) {
    if (error?.reason === 'SHIPMENT_LIST_CHANGED' && error.details?.items) {
      setDialog({ step: 'changed', items: error.details.items });
      reload();
      return;
    }
    // HTTP-клиент может не передать details: перепроверяем тот же список отдельным чтением.
    if (error?.code === 'CONFLICT' && ids?.length) {
      try {
        if (!(await check(ids))) return;
      } catch {
        // ниже – текст исходной ошибки
      }
    }
    notify(error?.message || 'Операция не выполнена');
  }

  async function check(ids) {
    const result = await api.checkShipment({ role, actorId, objectId, apartmentIds: ids });
    if (!result.ok) {
      setDialog({ step: 'changed', items: result.items });
      reload();
      return null;
    }
    return result;
  }

  async function openForm(back = false) {
    if (lock.current) return;
    if (!selection.length && !back) {
      notify(shipmentTexts.noSelection);
      return;
    }
    const next = back && draft ? draft : { ids: selection, date: today(), basis: '' };
    setDraft(next);
    setBusy(true);
    try {
      if (await check(next.ids)) setDialog({ step: 'form' });
    } catch (error) {
      failure(error);
    } finally {
      setBusy(false);
    }
  }

  async function reviewList() {
    if (lock.current) return;
    const verdict = validateShipmentDraft(draft);
    if (!verdict.ok) {
      notify(verdict.message);
      return;
    }
    setBusy(true);
    try {
      const result = await check(draft.ids);
      if (!result) return;
      const byId = new Map(candidates.map((item) => [item.apartmentId, item]));
      setDialog({
        step: 'confirm',
        // Согласованный список фиксируется здесь и без изменений уходит на подтверждение.
        agreed: result.items.map((item) => ({
          apartmentId: item.apartmentId,
          label: item.label,
          kitCode: byId.get(item.apartmentId)?.kitCode || '',
        })),
        idempotencyKey: newIdempotencyKey(),
      });
    } catch (error) {
      failure(error);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (lock.current || dialog?.step !== 'confirm') return;
    const ids = dialog.agreed.map((item) => item.apartmentId);
    setBusy(true);
    try {
      const result = await api.createShipment({
        role,
        actorId,
        objectId,
        apartmentIds: ids,
        agreedApartmentIds: ids,
        date: draft.date,
        basis: draft.basis,
        idempotencyKey: dialog.idempotencyKey,
      });
      setDialog(null);
      setDraft(null);
      updateSelection([]);
      notify(result.message || shipmentTexts.done(ids.length));
      await reload();
    } catch (error) {
      await failure(error, ids);
    } finally {
      setBusy(false);
    }
  }

  const close = () => {
    if (!busy) setDialog(null);
  };

  if (!visible) {
    return (
      <section className="shipments-page shipments-empty" aria-label="Отгрузки">
        <H3 role="heading" aria-level={1}>
          Нет доступа
        </H3>
        <BodyS>{shipmentTexts.forbidden}</BodyS>
      </section>
    );
  }

  return (
    <section className="shipments-page" aria-label="Отгрузки">
      <header className="shipments-head">
        <H3 role="heading" aria-level={1}>
          Отгрузки
        </H3>
        <BodyS className="shipments-muted">
          {objectName} ·{' '}
          {writable ? `${candidates.length} собранных неотгруженных комплектов` : 'История передач'}
        </BodyS>
      </header>
      {loadError && (
        <BodyS role="alert" className="shipments-error">
          {loadError}
        </BodyS>
      )}

      {writable && (
        <section className="shipments-block" aria-labelledby="ship-ready-title">
          <div className="shipments-block-head">
            <H4 id="ship-ready-title" role="heading" aria-level={2}>
              Готовые комплекты
            </H4>
            <div className="shipments-actions">
              <BodyS className="shipments-muted" id="shipSelected">
                Выбрано: {selectedCount}
              </BodyS>
              <Button
                view="default"
                text="Оформить отгрузку"
                disabled={!selectedCount || busy}
                onClick={() => openForm(false)}
              />
            </div>
          </div>
          <div className="shipments-table-wrap">
            <table className="shipments-table">
              <thead>
                <tr>
                  <th className="shipments-pick">
                    <input
                      ref={allBox}
                      type="checkbox"
                      aria-label="Выбрать все готовые комплекты"
                      checked={allSelected}
                      disabled={!selectable.size}
                      onChange={toggleAll}
                    />
                  </th>
                  <th>Квартира</th>
                  <th>Комплект</th>
                  <th>Шаблон</th>
                  <th>Статус комплекта</th>
                  <th>Исполнитель</th>
                </tr>
              </thead>
              <tbody>
                {candidates.map((item) => {
                  const on = selection.includes(item.apartmentId);
                  return (
                    <tr key={item.apartmentId} className={on ? 'picked' : undefined}>
                      <td className="shipments-pick">
                        <Checkbox
                          aria-label={`Выбрать комплект квартиры ${item.number}`}
                          checked={on}
                          disabled={!item.selectable}
                          title={item.blocker?.message || undefined}
                          onChange={() => toggle(item.apartmentId)}
                        />
                      </td>
                      <td>
                        <strong>{item.number}</strong>
                        <BodyXS className="shipments-muted">{aptMeta(item)}</BodyXS>
                      </td>
                      <td className="shipments-mono">{item.kitCode}</td>
                      <td>
                        {item.template ? (
                          <>
                            {item.template.name}
                            <BodyXS className="shipments-muted">
                              v{item.template.version}
                              {item.template.stateLabel ? ` · ${item.template.stateLabel}` : ''}
                            </BodyXS>
                          </>
                        ) : (
                          'Не назначен'
                        )}
                      </td>
                      <td>
                        <KitBadge />
                        {item.blocker && (
                          <BodyXS className="shipments-reason">{item.blocker.message}</BodyXS>
                        )}
                      </td>
                      <td className={item.worker ? undefined : 'shipments-muted'}>
                        {item.worker?.name || 'Не назначен'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="shipments-table-foot">
              <BodyXS className="shipments-muted">
                Показаны только собранные комплекты, ещё не переданные застройщику.
              </BodyXS>
              <BodyXS className="shipments-muted">Всего: {candidates.length}</BodyXS>
            </div>
          </div>
        </section>
      )}

      <section className="shipments-block shipments-history" aria-labelledby="ship-history-title">
        <H4 id="ship-history-title" role="heading" aria-level={2}>
          История отгрузок
        </H4>
        <div className="shipments-table-wrap">
          <table className="shipments-table" aria-label="История отгрузок">
            <thead>
              <tr>
                <th>Список квартир</th>
                <th>Дата</th>
                <th>Основание</th>
              </tr>
            </thead>
            <tbody>
              {history.map((shipment) => (
                <tr key={shipment.id}>
                  <td>
                    {(shipment.items || []).map(itemLabel).join(', ')}
                    <BodyXS className="shipments-muted">
                      Комплектов: {(shipment.items || []).length}
                    </BodyXS>
                  </td>
                  <td>{shipment.date}</td>
                  <td className="basis-text">{shipment.basis}</td>
                </tr>
              ))}
              {loaded && !loadError && history.length === 0 && (
                <tr>
                  <td colSpan={3}>Записей об отгрузках этого объекта пока нет.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {dialog?.step === 'form' && draft && (
        <ShipmentModal
          id="shipment-form"
          title="Оформить отгрузку"
          onClose={close}
          footer={
            <>
              <Button view="secondary" text="Закрыть" disabled={busy} onClick={close} />
              <Button view="default" text="Проверить список" disabled={busy} onClick={reviewList} />
            </>
          }
        >
          <BodyS>
            Выбрано комплектов: {draft.ids.length}. На следующем шаге подтвердите точный список.
          </BodyS>
          <label className="shipments-field">
            <BodyS as="span">Дата передачи</BodyS>
            <input
              id="shipdate"
              type="date"
              value={draft.date}
              onChange={(event) => setDraft({ ...draft, date: event.target.value })}
            />
          </label>
          <label className="shipments-field">
            <BodyS as="span">Основание передачи</BodyS>
            <textarea
              id="shipbasis"
              rows={6}
              maxLength={SHIPMENT_BASIS_MAX}
              placeholder="Номер и название акта, комментарий и другие сведения"
              value={draft.basis}
              onChange={(event) => setDraft({ ...draft, basis: event.target.value })}
            />
          </label>
        </ShipmentModal>
      )}

      {dialog?.step === 'confirm' && draft && (
        <ShipmentModal
          id="shipment-confirm"
          title="Подтвердить список комплектов"
          onClose={close}
          footer={
            <>
              <Button
                view="secondary"
                text="Назад"
                disabled={busy}
                onClick={() => openForm(true)}
              />
              <Button view="secondary" text="Закрыть" disabled={busy} onClick={close} />
              <Button
                view="default"
                text="Подтвердить передачу"
                disabled={busy}
                onClick={confirm}
              />
            </>
          }
        >
          <BodyS>Будут переданы застройщику следующие комплекты — {dialog.agreed.length} шт.</BodyS>
          <table className="shipments-table" aria-label="Передаваемые комплекты">
            <thead>
              <tr>
                <th>Квартира</th>
                <th>Комплект</th>
                <th>Статус</th>
              </tr>
            </thead>
            <tbody>
              {dialog.agreed.map((item) => (
                <tr key={item.apartmentId}>
                  <td>{item.label}</td>
                  <td className="shipments-mono">{item.kitCode}</td>
                  <td>
                    <KitBadge />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <H4 as="h3" className="shipments-subtitle">
            Дата передачи
          </H4>
          <BodyS>{draft.date}</BodyS>
          <H4 as="h3" className="shipments-subtitle">
            Основание
          </H4>
          <BodyS className="basis-text">{draft.basis}</BodyS>
          <BodyS className="shipments-muted">
            После подтверждения обычный рабочий доступ интегратора к этим комплектам прекратится.
          </BodyS>
        </ShipmentModal>
      )}

      {dialog?.step === 'changed' && (
        <ShipmentModal
          id="shipment-changed"
          title={shipmentTexts.listChanged}
          onClose={close}
          footer={<Button view="secondary" text="Закрыть" onClick={close} />}
        >
          <BodyS>{shipmentTexts.listChangedHint}</BodyS>
          <table className="shipments-table" aria-label="Результат проверки">
            <thead>
              <tr>
                <th>Квартира</th>
                <th>Результат</th>
              </tr>
            </thead>
            <tbody>
              {dialog.items.map((item) => (
                <tr key={item.apartmentId}>
                  <td>{item.label}</td>
                  <td>{item.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ShipmentModal>
      )}

      <div role="status" aria-live="polite" className={toast ? 'shipments-toast' : undefined}>
        {toast}
      </div>
    </section>
  );
}
