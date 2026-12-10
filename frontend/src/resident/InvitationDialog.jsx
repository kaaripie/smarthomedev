import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, BodyS, Button, H4, Modal, TextArea, TextField } from '@salutejs/sdds-serv';
import { RegistrySelect } from '../registry/RegistrySelect.jsx';
import { INVITATION_LIFETIMES } from './invitation-rules.mjs';
import {
  absoluteLink,
  copyText,
  drawInviteCanvas,
  saveInviteImage,
  saveInviteText,
  shareText,
} from './invite-share.mjs';
import './invitation.css';
import { createLatestLoader } from './latest-loader.mjs';
import { visibleInvitation, visibleShare } from './visible-invitation.mjs';

// Модальное окно «Навигационное приглашение · квартира N» (openResidentInvite прототипа).
// Все решения — на стороне API ЛК: окно только показывает карточку приглашения и
// отправляет команды с ревизией. Публичная страница открывается в новом окне без
// сессии сотрудника (noopener, noreferrer).

export const BADGE_VIEWS = {
  gray: 'default',
  blue: 'accent',
  yellow: 'warning',
  red: 'negative',
  green: 'positive',
};

export function invitationExpiryLine(view, timeZone = 'Europe/Moscow') {
  const i = view.invitation;
  if (!i) return 'Не сформировано';
  return i.expiresAt
    ? `Действует до ${new Date(i.expiresAt).toLocaleString('ru-RU', { timeZone })}`
    : 'Срок действия не ограничен';
}

function responsibleText(view) {
  if (!view.responsible) return 'Не назначен';
  return `${view.responsible.name}${view.responsible.hasContacts ? '' : ' · нет контактов'}`;
}

const CONFIRMS = {
  reissue: (n) =>
    `Перевыпустить навигационное приглашение квартиры ${n}? Прежняя ссылка и ссылка получения дома перестанут действовать.`,
  revoke: (n) => `Отозвать приглашение квартиры ${n}? Текущий код станет недействительным.`,
};

// api — операции кабинета, привязанные к объекту сессии (objectId подставлен).
export function InvitationDialog({ api, rowId, latest, onClose, onChanged, notify }) {
  const [loadedView, setView] = useState(null);
  // Только ответ для текущей квартиры; share — только владельцу (см. visible-invitation).
  const view = visibleInvitation(loadedView, rowId);
  // latest — строка этой квартиры из уже полученного обзора (ревизия и ответственный).
  const share = visibleShare(view, latest);
  const [error, setError] = useState('');
  const [lifetime, setLifetime] = useState('month');
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const textRef = useRef(null);
  const loaded = useRef(false);

  // Последний запрос побеждает: задержавшийся опрос не откатывает карточку после команды.
  const load = useMemo(
    () =>
      createLatestLoader(() => api.getApartmentInvitation({ rowId }), {
        apply: (next) => {
          setView(next);
          if (!loaded.current) setLifetime(next.invitation?.lifetime || 'month');
          loaded.current = true;
          setError('');
        },
        fail: (e) => setError(e?.message || 'Не удалось загрузить приглашение'),
      }),
    [api, rowId],
  );
  useEffect(() => {
    load();
    // Житель в другом окне подтвердил адрес, отказался или получил дом: в демо приходит
    // событие storage, в HTTP-режиме карточка перечитывается раз в 30 с.
    window.addEventListener('storage', load);
    const timer = setInterval(load, 30000);
    return () => {
      window.removeEventListener('storage', load);
      clearInterval(timer);
      load.stop();
    };
  }, [load]);

  // Обзор узнал более новую ревизию (смена ответственного, команда, вторая вкладка): карточку
  // перечитываем; до ответа share скрывает visibleShare.
  const latestRevision = latest?.revision;
  const viewRevision = view?.revision;
  useEffect(() => {
    if (
      Number.isFinite(latestRevision) &&
      Number.isFinite(viewRevision) &&
      latestRevision > viewRevision
    )
      load();
  }, [latestRevision, viewRevision, load]);

  async function command(kind) {
    if (lock.current || !view) return;
    lock.current = true;
    setBusy(true);
    try {
      const input = { rowId, expectedRevision: view.revision };
      const next =
        kind === 'revoke'
          ? await api.revokeApartmentInvitation(input)
          : await api.issueApartmentInvitation({
              ...input,
              lifetime,
              replace: Boolean(view.invitation),
            });
      // Ответ команды свежее любого чтения в пути: старый опрос не перекрывает его.
      load.stop();
      setView(next);
      setAsk(null);
      setError('');
      onChanged?.(next);
    } catch (e) {
      setError(e?.message || 'Команда не выполнена');
      setAsk(null);
      if (e?.code === 'CONFLICT') load();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const text = share ? shareText(view) : '';
  const image = useMemo(() => {
    if (!share) return null;
    try {
      return drawInviteCanvas(view).toDataURL('image/png');
    } catch {
      return null;
    }
  }, [view, share]);

  async function copy() {
    const ok = await copyText(text, textRef.current);
    notify?.(
      ok
        ? 'Текст приглашения скопирован'
        : 'Не удалось скопировать. Выделите текст и скопируйте вручную.',
    );
  }

  const title = `Навигационное приглашение · квартира ${view?.number ?? ''}`;
  const n = view?.number;
  let footer;
  if (ask) {
    footer = (
      <>
        <Button
          size="s"
          view="critical"
          text={ask === 'revoke' ? 'Отозвать' : 'Перевыпустить'}
          disabled={busy}
          onClick={() => command(ask)}
        />
        <Button
          size="s"
          view="secondary"
          text="Отмена"
          disabled={busy}
          onClick={() => setAsk(null)}
        />
      </>
    );
  } else {
    footer = (
      <>
        {view?.canIssue && (
          <>
            <div className="invite-lifetime">
              <RegistrySelect
                label="Срок навигационной ссылки"
                value={lifetime}
                options={Object.entries(INVITATION_LIFETIMES).map(([value, label]) => ({
                  value,
                  label,
                }))}
                onChange={setLifetime}
              />
            </div>
            <Button
              size="s"
              view="accent"
              text={view.invitation ? 'Перевыпустить' : 'Сформировать'}
              disabled={busy}
              onClick={() => (view.invitation ? setAsk('reissue') : command('issue'))}
            />
          </>
        )}
        {view?.canRevoke && (
          <Button
            size="s"
            view="critical"
            text="Отозвать"
            disabled={busy}
            onClick={() => setAsk('revoke')}
          />
        )}
        <Button size="s" view="secondary" text="Закрыть" onClick={onClose} />
      </>
    );
  }

  return (
    <Modal
      id="resident-invite"
      opened
      withBlur
      closeOnEsc
      closeOnOverlayClick={false}
      onClose={onClose}
    >
      <section
        className="invite-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="resident-invite-title"
      >
        <H4 id="resident-invite-title" role="heading" aria-level={2}>
          {title}
        </H4>
        <div className="invite-modal-body">
          {!view && !error && <BodyS>Загружаем приглашение…</BodyS>}
          {error && (
            <p className="invite-notice warn" role="alert">
              {error}
            </p>
          )}
          {view && (
            <>
              <div className="invite-status">
                <Badge
                  text={view.status.label}
                  view={BADGE_VIEWS[view.status.color]}
                  appearance="transparent"
                  size="s"
                  data-status={view.status.key}
                />
                <span>{invitationExpiryLine(view, share?.timeZone)}</span>
              </div>
              <p className="invite-muted">Ответственный менеджер: {responsibleText(view)}</p>
              {view.blocker && <p className="invite-notice warn">{view.blocker.message}</p>}
              {ask && (
                <p className="invite-notice warn" role="alert">
                  {CONFIRMS[ask](n)}
                </p>
              )}
              {share && (
                <div className="invite-columns">
                  <section>
                    <h3>Ссылка для жителя</h3>
                    <TextField
                      readOnly
                      value={absoluteLink(share.url)}
                      aria-label="Навигационная ссылка"
                    />
                    <div className="invite-actions">
                      <Button
                        view="secondary"
                        size="s"
                        text="Скопировать текст"
                        disabled={!view.usable}
                        onClick={copy}
                      />
                      <Button
                        view="secondary"
                        size="s"
                        text="Сохранить .txt"
                        disabled={!view.usable}
                        onClick={() => saveInviteText(view)}
                      />
                    </div>
                    <TextArea
                      ref={textRef}
                      readOnly
                      rows={9}
                      value={text}
                      aria-label="Текст приглашения"
                    />
                  </section>
                  <section>
                    <h3>Приглашение с QR</h3>
                    {image && (
                      <img className="invite-image" src={image} alt="Навигационное приглашение" />
                    )}
                    <div className="invite-actions">
                      <Button
                        view="secondary"
                        size="s"
                        text="Сохранить PNG"
                        disabled={!view.usable}
                        onClick={() => saveInviteImage(view)}
                      />
                    </div>
                  </section>
                </div>
              )}
              {share && (
                <div className="invite-preview">
                  <Button
                    size="s"
                    view="secondary"
                    text="Посмотреть страницу жителя"
                    onClick={() =>
                      window.open(absoluteLink(share.url), '_blank', 'noopener,noreferrer')
                    }
                  />
                </div>
              )}
              <p className="invite-muted">
                Долгосрочная ссылка ведёт на навигационную страницу. Ссылка получения дома выдаётся
                только после подтверждения адреса и действует 10 минут. В прототипе вызов УД,
                авторизация PWA и получение дома эмулируются.
              </p>
            </>
          )}
        </div>
        <div className="invite-modal-footer">{footer}</div>
      </section>
    </Modal>
  );
}
