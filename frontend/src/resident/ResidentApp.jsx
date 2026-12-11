import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@salutejs/sdds-serv';
import { residentApi as defaultApi } from './resident-api.ts';
import { demoBuild } from '../build-mode.ts';
import {
  CONTACTS_UNAVAILABLE,
  DEMO_NOTE,
  countdownText,
  receiptFailureScreen,
  refreshDelay,
  residentScreen,
  technicalScreen,
  telHref,
  wrongApartmentScreen,
} from './view.ts';
import { qrDataUrl } from './qr.ts';
import { DangerButton } from '../DangerButton.jsx';
import './resident.css';

// Публичная навигационная страница жителя (#/resident/<token>, #resident/<token>).
// Не использует сессию сотрудника, оболочку и реестр ЛК. Токен не выводится в журнал,
// заголовок документа и аналитику.

export function useSecretPageHead() {
  useEffect(() => {
    const added = [];
    const previous = [];
    for (const [name, content] of [
      ['robots', 'noindex, nofollow'],
      ['referrer', 'no-referrer'],
    ]) {
      let meta = document.head.querySelector(`meta[name="${name}"]`);
      if (meta) previous.push([meta, meta.getAttribute('content')]);
      else {
        meta = document.createElement('meta');
        meta.setAttribute('name', name);
        document.head.append(meta);
        added.push(meta);
      }
      meta.setAttribute('content', content);
    }
    const title = document.title;
    document.title = 'Салют · Умный дом';
    document.body.classList.add('resident-mode');
    return () => {
      for (const meta of added) meta.remove();
      for (const [meta, content] of previous) meta.setAttribute('content', content);
      document.title = title;
      document.body.classList.remove('resident-mode');
    };
  }, []);
}

function Contacts({ contacts }) {
  if (!contacts) return null;
  const { head, manager } = contacts;
  return (
    <section className="resident-contact" aria-label="Контакты">
      <b>{head}</b>
      {manager ? (
        <>
          <p>{manager.name}</p>
          {manager.phone && (
            <p>
              Телефон: <a href={telHref(manager.phone)}>{manager.phone}</a>
            </p>
          )}
          {manager.email && (
            <p>
              E-mail: <a href={`mailto:${manager.email}`}>{manager.email}</a>
            </p>
          )}
          {manager.hours && <p className="resident-muted">{manager.hours}</p>}
        </>
      ) : (
        <p>{CONTACTS_UNAVAILABLE}</p>
      )}
    </section>
  );
}

// Перечитывание по окончании срока планирует ResidentApp (refreshDelay).
function Countdown({ validUntil }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span>{countdownText(validUntil, now)}</span>;
}

const VIEWS = { primary: 'accent', secondary: 'secondary' };

const absolute = (url) => (url.startsWith('#') ? new URL(url, window.location.href).href : url);

function ReceiptQr({ url }) {
  const src = useMemo(() => {
    try {
      return qrDataUrl(url);
    } catch {
      return null;
    }
  }, [url]);
  return src ? <img className="resident-qr" src={src} alt="QR ссылки получения дома" /> : null;
}

export function ResidentScreen({ screen, onAction, busyAction, offline, onRetry, onNotice }) {
  const negative = ['error', 'warning'].includes(screen.notice?.kind);
  const notice = negative ? screen.notice.text : '';
  useEffect(() => {
    if (notice) onNotice(notice);
  }, [notice, onNotice]);
  useEffect(() => {
    if (offline)
      onNotice(
        'Не удаётся загрузить страницу. Проверьте подключение к интернету и обновите страницу. Ваше приглашение при этом не пострадало.',
      );
  }, [offline, onNotice]);
  const live = screen.busy ? { 'aria-busy': true, role: 'status' } : {};
  return (
    <main className="resident-page">
      <div className="resident-brand">Салют · Умный дом</div>
      {offline && (
        <Button size="s" view="clear" type="button" onClick={onRetry}>
          Обновить страницу
        </Button>
      )}
      <section className="resident-card" data-state={screen.state} {...live}>
        <h1>{screen.title}</h1>
        {screen.apartment && (
          <div className="resident-address">
            <strong className="resident-apt">Квартира {screen.apartment.number}</strong>
            {screen.apartment.address && (
              <span className="resident-addr">{screen.apartment.address}</span>
            )}
            {screen.apartment.meta && (
              <small className="resident-meta">{screen.apartment.meta}</small>
            )}
          </div>
        )}
        {screen.notice && !negative && (
          <div className={`resident-${screen.notice.kind}`}>{screen.notice.text}</div>
        )}
        {screen.heading && <h2>{screen.heading}</h2>}
        {screen.paragraphs.map((text) => (
          <p key={text}>{text}</p>
        ))}
        {screen.muted.map((text) => (
          <p key={text} className="resident-muted">
            {text}
          </p>
        ))}
        {screen.receipt && (
          <>
            <a className="resident-link-button" href={screen.receipt.url} rel="noreferrer">
              {screen.receipt.label}
            </a>
            <a className="resident-url" href={screen.receipt.url} rel="noreferrer">
              {absolute(screen.receipt.url)}
            </a>
            <ReceiptQr url={absolute(screen.receipt.url)} />
            <div className="resident-expiry">
              {screen.receipt.until} · <Countdown validUntil={screen.receipt.validUntil} />
            </div>
          </>
        )}
        {screen.backLink && (
          <a className="resident-link-button" href={screen.backLink.url}>
            {screen.backLink.label}
          </a>
        )}
        {screen.actions.map((action) => {
          if (action.id !== 'reload' && !onAction) return null;
          const busy = busyAction === action.id;
          const ActionButton = action.view === 'danger' ? DangerButton : Button;
          return (
            <div className="resident-action" key={action.id}>
              <ActionButton
                stretching="filled"
                size="l"
                view={VIEWS[action.view] ?? 'accent'}
                text={busy && action.busyLabel ? action.busyLabel : action.label}
                // Повторное нажатие во время запроса не создаёт вторую ссылку (NP-34).
                disabled={Boolean(busyAction) && (busy || action.view !== 'secondary')}
                autoFocus={action.autoFocus}
                data-action={action.id}
                onClick={() => (action.id === 'reload' ? onRetry() : onAction(action.id))}
              />
            </div>
          );
        })}
        {screen.expiry && <small className="resident-expiry">{screen.expiry}</small>}
        <Contacts contacts={screen.contacts} />
      </section>
      {demoBuild && <div className="resident-demo">{DEMO_NOTE}</div>}
    </main>
  );
}

const WORKING = new Set(['NP-30', 'NP-31', 'NP-32']);
const CONFIRM_ACTIONS = new Set(['confirm', 'renew', 'retry']);

// Перечитывание: плановое (refreshDelay), по событию storage (демо) и по запросу.
export function usePublicResource(load, api, schedule) {
  const [data, setData] = useState(null);
  const [failure, setFailure] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    let alive = true;
    load().then(
      (next) => {
        if (!alive) return;
        setData(next);
        setFailure(null);
      },
      (error) => {
        if (alive) setFailure(failureOf(error));
      },
    );
    return () => {
      alive = false;
    };
  }, [load, attempt]);
  useEffect(() => {
    let delay = null;
    if (failure?.code === 'RATE_LIMITED') delay = (failure.retryAfter ?? 600) * 1000;
    else if (data && !failure) delay = schedule(data);
    if (delay == null) return undefined;
    const timer = setTimeout(reload, delay);
    return () => clearTimeout(timer);
  }, [data, failure, reload, schedule]);
  useEffect(() => {
    // An unknown link will not become an invitation. Background cabinet writes must
    // not spend more attempts on that link or restart a blocked client.
    if (data?.state === 'NP-01' || failure?.code === 'RATE_LIMITED') return undefined;
    let key = null;
    let alive = true;
    Promise.resolve(api.storageKey?.()).then((value) => {
      if (alive) key = value;
    });
    const onStorage = (event) => {
      if (key && (event.key === key || event.key === null)) reload();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      alive = false;
      window.removeEventListener('storage', onStorage);
    };
  }, [api, reload, data?.state, failure?.code]);
  return { data, setData, failure, setFailure, reload };
}

export const failureOf = (error) => ({
  code: error?.code === 'RATE_LIMITED' ? 'RATE_LIMITED' : 'UNAVAILABLE',
  retryAfter: error?.retryAfter ?? null,
});

export function ResidentApp({ token, api = defaultApi, onNotice }) {
  useSecretPageHead();
  const load = useCallback(() => api.getResidentPage(token), [api, token]);
  const {
    data: page,
    setData,
    failure,
    setFailure,
    reload,
  } = usePublicResource(load, api, refreshDelay);
  // Переходные состояния клиента: NP-33 (подтверждение отказа), NP-34 (запрос), NP-35.
  const [overlay, setOverlay] = useState(null);
  const [busyAction, setBusyAction] = useState(null);
  const busyRef = useRef(false);

  async function run(action, request) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyAction(action);
    try {
      setData(await request());
      setFailure(null);
      setOverlay(null);
    } catch (error) {
      if (error?.code === 'RATE_LIMITED') setFailure(failureOf(error));
      else if (CONFIRM_ACTIONS.has(action)) {
        setOverlay({ kind: 'receipt-failed', supportCode: error?.supportCode ?? null });
      } else setFailure(failureOf(error));
    } finally {
      busyRef.current = false;
      setBusyAction(null);
    }
  }

  function onAction(id) {
    if (CONFIRM_ACTIONS.has(id)) run(id, () => api.confirmResidentApartment(token));
    else if (id === 'reject') setOverlay({ kind: 'wrong' });
    else if (id === 'reject-cancel') setOverlay(null);
    else if (id === 'reject-confirm') run(id, () => api.rejectResidentApartment(token));
  }

  let screen;
  let offline = false;
  // Переходные экраны имеют смысл только в рабочих состояниях (как navWrongAsk прототипа).
  const working = page && WORKING.has(page.state);
  if (failure?.code === 'RATE_LIMITED') screen = technicalScreen('NP-52', failure.retryAfter);
  else if (failure && page) {
    // Потеря связи во время работы: прежнее содержимое не скрывается, баннер поверх.
    screen = residentScreen(page);
    offline = true;
  } else if (failure) screen = technicalScreen('NP-51');
  else if (!page) screen = technicalScreen('NP-50');
  else if (working && overlay?.kind === 'wrong') screen = wrongApartmentScreen(page);
  else if (working && overlay?.kind === 'receipt-failed') {
    screen = receiptFailureScreen(page, overlay.supportCode);
  } else screen = residentScreen(page);

  return (
    <ResidentScreen
      screen={screen}
      onNotice={onNotice}
      onAction={onAction}
      busyAction={busyAction}
      offline={offline}
      onRetry={reload}
    />
  );
}
