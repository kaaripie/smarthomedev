import { notifyFailure } from '../notice-channel.ts';
// Страница «Отгрузки» (UC-17). Эталон – прототип v8.12: shipments(), openShipmentForm,
// confirmShipment, finishShipment, showShipmentChanged. Все данные и решения – только через
// операции API ЛК (listShipmentCandidates, listShipments, checkShipment, createShipment);
// компонент не обращается к УД и не вычисляет готовность сам – показывает ответ сервера.
import { NegativeNotice } from '../notify.jsx';
import { CabinetTable } from '../CabinetData.jsx';
import { formatCalendarDate } from '../cabinet-dates.ts';
import { CabinetModal } from '../ui/CabinetModal.jsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BodyS, BodyXS, Button, Checkbox, DatePicker, H3, H4, TextArea } from '@salutejs/sdds-serv';
import {
  SHIPMENT_BASIS_MAX,
  canCreateShipment,
  canViewShipments,
  shipmentTexts,
  validateShipmentDraft,
  isShipmentDate,
} from './shipment-rules.ts';
import { StatusBadge } from '../KitStatusBadges.jsx';
import { kitViews } from '../registry-view.ts';
import { stages } from '../domain.ts';
import './shipments.css';
import { AssigneeName } from '../ui/Unassigned.jsx';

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

// В отгрузке только собранные комплекты: бейдж этапа packed из общей таблицы цветов.
const packedBadge = { key: 'kit', text: stages.packed, view: kitViews.packed };
function KitBadge() {
  return <StatusBadge badge={packedBadge} />;
}

function ShipmentModal({ id, title, children, footer, onClose }) {
  return (
    <CabinetModal
      id={id}
      title={title}
      footer={footer}
      onClose={onClose}
      className="shipments-modal"
      bodyClassName="shipments-modal-body"
      footerClassName="shipments-modal-footer"
    >
      {children}
    </CabinetModal>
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
  onRefresh,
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
    notifyFailure(error?.message || 'Операция не выполнена');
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
      notifyFailure(shipmentTexts.noSelection);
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
      notifyFailure(verdict.message);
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
        <div className="shipments-title-row">
          <H3 role="heading" aria-level={1}>
            Отгрузки
          </H3>
          <Button size="s" view="secondary" text="Обновить данные" onClick={onRefresh} />
        </div>
        {loaded && !loadError && (
          <BodyS className="shipments-muted">
            {objectName} · Отгружено комплектов:{' '}
            {history.reduce((n, row) => n + (row.items?.length ?? 0), 0)}
          </BodyS>
        )}
      </header>
      {loadError && <NegativeNotice text={loadError} />}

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
                size="s"
                view={dialog ? 'secondary' : 'accent'}
                text="Оформить отгрузку"
                disabled={!selectedCount || busy}
                onClick={() => openForm(false)}
              />
            </div>
          </div>
          <div className="shipments-table-wrap">
            <CabinetTable
              label="Готовые комплекты"
              className="shipments-table"
              data={candidates}
              setRowProps={(row) => ({ 'aria-selected': selection.includes(row.apartmentId) })}
              columns={[
                {
                  id: 'pick',
                  width: 44,
                  label: () => (
                    <Checkbox
                      aria-label="Выбрать все готовые комплекты"
                      checked={allSelected}
                      indeterminate={selectedCount > 0 && !allSelected}
                      disabled={!selectable.size}
                      onChange={toggleAll}
                    />
                  ),
                  renderCell: (_, item) => (
                    <Checkbox
                      aria-label={`Выбрать комплект квартиры ${item.number}`}
                      checked={selection.includes(item.apartmentId)}
                      disabled={!item.selectable}
                      title={item.blocker?.message || undefined}
                      onChange={() => toggle(item.apartmentId)}
                    />
                  ),
                },
                {
                  id: 'number',
                  label: 'Квартира',
                  renderCell: (_, item) => (
                    <>
                      <strong>{item.number}</strong>
                      <BodyXS className="shipments-muted">{aptMeta(item)}</BodyXS>
                    </>
                  ),
                },
                {
                  id: 'kitCode',
                  label: 'Комплект',
                  setCellProps: () => ({ className: 'shipments-mono' }),
                },
                {
                  id: 'template',
                  label: 'Шаблон',
                  renderCell: (template) =>
                    template ? (
                      <>
                        {template.name}
                        <BodyXS className="shipments-muted">
                          v{template.version}
                          {template.stateLabel ? ` · ${template.stateLabel}` : ''}
                        </BodyXS>
                      </>
                    ) : (
                      'Не назначен'
                    ),
                },
                {
                  id: 'kitStatus',
                  label: 'Статус комплекта',
                  renderCell: (_, item) => (
                    <>
                      <KitBadge />
                      {item.blocker && (
                        <BodyXS className="shipments-reason">{item.blocker.message}</BodyXS>
                      )}
                    </>
                  ),
                },
                {
                  id: 'worker',
                  label: 'Исполнитель',
                  renderCell: (worker) => <AssigneeName name={worker?.name} />,
                },
              ]}
            />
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
          <CabinetTable
            label="История отгрузок"
            data={history}
            columns={[
              {
                id: 'items',
                label: 'Список квартир',
                renderCell: (items = []) => (
                  <>
                    {(items || []).map(itemLabel).join(', ')}
                    <BodyXS className="shipments-muted">Комплектов: {(items || []).length}</BodyXS>
                  </>
                ),
              },
              { id: 'date', label: 'Дата', renderCell: formatCalendarDate },
              {
                id: 'basis',
                label: 'Основание',
                setCellProps: () => ({ className: 'basis-text' }),
              },
            ]}
            bottomContent={
              loaded && !loadError && history.length === 0 ? (
                <BodyS className="shipments-table-foot">
                  Записей об отгрузках этого объекта пока нет.
                </BodyS>
              ) : null
            }
          />
        </div>
      </section>

      {dialog?.step === 'form' && draft && (
        <ShipmentModal
          id="shipment-form"
          title="Оформить отгрузку"
          onClose={close}
          footer={
            <>
              <Button size="s" view="secondary" text="Закрыть" disabled={busy} onClick={close} />
              <Button
                size="s"
                view="accent"
                text="Проверить список"
                disabled={busy}
                onClick={reviewList}
              />
            </>
          }
        >
          <BodyS>
            Выбрано комплектов: {draft.ids.length}. На следующем шаге подтвердите точный список.
          </BodyS>
          <DatePicker
            label="Дата передачи"
            labelPlacement="outer"
            format="DD.MM.YYYY"
            placeholder="ДД.ММ.ГГГГ"
            lang="ru"
            preserveInvalidOnBlur
            value={draft.dateInput ?? draft.date.split('-').reverse().join('.')}
            valueError={Boolean(draft.dateInput && !isShipmentDate(draft.date))}
            onChangeValue={(event, formatted = '') => {
              const raw = event?.type === 'change' ? event.target.value : formatted;
              const date = raw.split('.').reverse().join('-');
              setDraft((previous) => ({ ...previous, dateInput: raw, date }));
            }}
          />
          <TextArea
            label="Основание передачи"
            aria-label="Основание передачи"
            labelPlacement="outer"
            id="shipbasis"
            rows={6}
            maxLength={SHIPMENT_BASIS_MAX}
            placeholder="Номер и название акта, комментарий и другие сведения"
            value={draft.basis}
            onChange={(event) => setDraft({ ...draft, basis: event.target.value })}
          />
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
                size="s"
                view="secondary"
                text="Назад"
                disabled={busy}
                onClick={() => openForm(true)}
              />
              <Button size="s" view="secondary" text="Закрыть" disabled={busy} onClick={close} />
              <Button
                size="s"
                view="accent"
                text="Подтвердить передачу"
                disabled={busy}
                onClick={confirm}
              />
            </>
          }
        >
          <BodyS>Будут переданы застройщику следующие комплекты — {dialog.agreed.length} шт.</BodyS>
          <CabinetTable
            label="Передаваемые комплекты"
            data={dialog.agreed}
            columns={[
              { id: 'label', label: 'Квартира' },
              {
                id: 'kitCode',
                label: 'Комплект',
                setCellProps: () => ({ className: 'shipments-mono' }),
              },
              { id: 'status', label: 'Статус', renderCell: () => <KitBadge /> },
            ]}
          />
          <H4 as="h3" className="shipments-subtitle">
            Дата передачи
          </H4>
          <BodyS>{formatCalendarDate(draft.date)}</BodyS>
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
          footer={<Button size="s" view="secondary" text="Закрыть" onClick={close} />}
        >
          <BodyS>{shipmentTexts.listChangedHint}</BodyS>
          <CabinetTable
            label="Результат проверки"
            data={dialog.items}
            columns={[
              { id: 'label', label: 'Квартира' },
              { id: 'message', label: 'Результат' },
            ]}
          />
        </ShipmentModal>
      )}

      <div role="status" aria-live="polite" className={toast ? 'shipments-toast' : undefined}>
        {toast}
      </div>
    </section>
  );
}
