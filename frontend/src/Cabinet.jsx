import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BodyS, Button, H3, Note, Select } from '@salutejs/sdds-serv';
import { applicationApi } from './api/application.mjs';
import { demoBuild } from './build-mode.mjs';
import { DemoAccountBar, DemoResetMenu } from './demo/DemoControls.jsx';
import { cabinetHash, readCabinetRoute, validateWorkspace } from './cabinet-route.mjs';
import { ShipmentsPage } from './shipments_service/ShipmentsPage.jsx';
import { TemplatesPage } from './templates/TemplatesPage.jsx';
import { UsersPage } from './users_object/UsersPage.jsx';
import { AddObjectDialog, ObjectInfoPage } from './users_object/ObjectInfoPage.jsx';
import { ProfilePage } from './users_object/ProfilePage.jsx';
import './cabinet.css';

const available = new Set(['apartments', 'templates', 'shipments', 'users', 'info']);
const api = applicationApi;
const isDemo = demoBuild && api.mode === 'demo';

export function Cabinet({ RegistrySection }) {
  const [route, setRoute] = useState(() => readCabinetRoute(location.hash));
  const [workspace, setWorkspace] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tick, setTick] = useState(0);
  const [accounts, setAccounts] = useState([]);
  const [busy, setBusy] = useState(false);
  const [newObjectRevision, setNewObjectRevision] = useState(null);
  const [shipmentSelection, setShipmentSelection] = useState([]);
  const epoch = useRef(0);
  const reconcile = useRef(false);
  const profile = useRef(null);
  const sectionNav = useRef(null);
  useEffect(() => {
    const nav = sectionNav.current;
    const link = nav?.querySelector('[aria-current="page"]');
    if (!link || nav.scrollWidth <= nav.clientWidth) return;
    const box = nav.getBoundingClientRect();
    const current = link.getBoundingClientRect();
    if (current.right > box.right) nav.scrollLeft += Math.ceil(current.right - box.right);
    else if (current.left < box.left) nav.scrollLeft -= Math.ceil(box.left - current.left);
  }, [workspace, route.page]);
  const refresh = useCallback(() => {
    reconcile.current = true;
    epoch.current++;
    setWorkspace(null);
    setTick((v) => v + 1);
  }, []);
  function navigate(objectId, page, { keepSelection = false } = {}) {
    if (!keepSelection) setShipmentSelection([]);
    if (profile.current) profile.current.open = false;
    setNotice('');
    const hash = cabinetHash(objectId, page);
    if (location.hash !== hash) location.hash = hash;
    else refresh();
  }
  useEffect(() => {
    const change = () => {
      epoch.current++;
      setWorkspace(null);
      setNewObjectRevision(null);
      setError('');
      setNotice('');
      setRoute(readCabinetRoute(location.hash));
    };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  useEffect(() => {
    const ticket = ++epoch.current;
    let active = true;
    setError('');
    async function load() {
      const explicit = reconcile.current;
      reconcile.current = false;
      let current = validateWorkspace(await api.getWorkspace(route, { reconcile: explicit }));
      if (!route.objectId && !current.selectedObjectId && current.defaultObjectId) {
        current = validateWorkspace(
          await api.getWorkspace({ ...route, objectId: current.defaultObjectId }),
        );
      }
      const list = isDemo ? (await api.listDemoAccounts()).items : [];
      if (active && ticket === epoch.current) {
        setWorkspace(current);
        setAccounts(list);
      }
    }
    load().catch((e) => {
      if (active && ticket === epoch.current) {
        setWorkspace(null);
        setError(e.message);
      }
    });
    return () => {
      active = false;
    };
  }, [route, tick]);
  async function switchActor(actorId) {
    if (!isDemo || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.switchDemoAccount({ actorId });
      const next = validateWorkspace(await api.getWorkspace({ page: 'apartments' }));
      const objectId = next.objects.some((o) => o.id === workspace?.selectedObjectId)
        ? workspace.selectedObjectId
        : next.defaultObjectId;
      const nextContext =
        objectId === next.selectedObjectId
          ? next
          : validateWorkspace(await api.getWorkspace({ objectId, page: route.page }));
      const page =
        nextContext.sections.some((item) => item.id === route.page && available.has(item.id)) ||
        route.page === 'profile'
          ? route.page
          : nextContext.sections.find((item) => available.has(item.id))?.id || 'profile';
      setShipmentSelection([]);
      navigate(objectId, page);
    } catch (e) {
      setWorkspace(null);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function reset() {
    if (!isDemo || busy) return;
    setBusy(true);
    try {
      await api.resetDemo();
      setShipmentSelection([]);
      setNotice('Демоданные сброшены');
      refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function addObject() {
    try {
      const next = validateWorkspace(await api.getWorkspace(route));
      if (!next.canCreateObject || next.account.id !== workspace?.account.id)
        throw new Error('Нет права на операцию');
      setNewObjectRevision(next.revision);
    } catch (e) {
      setError(e.message);
    }
  }
  const objectId = workspace?.selectedObjectId;
  const object = workspace?.objects.find((o) => o.id === objectId);
  const sections = workspace?.sections.filter((item) => available.has(item.id)) || [];
  const profileAllowed = workspace?.profileMenu.some((item) => item.id === 'profile');
  const sectionAllowed = sections.some((item) => item.id === route.page);
  const page = route.page;
  const identity = workspace ? { role: workspace.role, actorId: workspace.account.id } : {};
  const pageProps = {
    api,
    identity,
    objectId,
    onChanged: (result) => {
      setNotice(result.changedIds ? 'Состав команды обновлён' : 'Данные объекта сохранены');
      refresh();
    },
  };
  const ctx = { api, ...identity, objectId };
  const routeKey = JSON.stringify([workspace?.account.id, objectId, page]);
  return (
    <>
      {isDemo && (
        <div className="cab-demo">
          <div className="cab-limit cab-demo-inner">
            <span className="cab-mode">
              <i aria-hidden="true" />
              Демонстрационный кабинет
            </span>
            {workspace && (
              <DemoAccountBar
                accounts={accounts}
                actorId={workspace.account.id}
                disabled={busy}
                onChange={switchActor}
              />
            )}
            <DemoResetMenu disabled={busy} onReset={reset} />
          </div>
        </div>
      )}
      {workspace && (
        <header className="cab-header" aria-label="Шапка кабинета">
          <div className="cab-limit cab-bar">
            <span className="cab-brand" aria-label="Sber Devices">
              SBER
              <br />
              DEVICES
            </span>
            <div className="cab-objects">
              <Select
                aria-label="Выбор объекта"
                size="s"
                disabled={busy || (!workspace.objects.length && !workspace.canCreateObject)}
                value={objectId || ''}
                placeholder={workspace.objectPlaceholder || 'Выберите объект'}
                items={[
                  ...workspace.objects.map((o) => ({ value: o.id, label: o.name })),
                  ...(workspace.canCreateObject
                    ? [{ value: '+', label: '＋ Добавить объект' }]
                    : []),
                ]}
                onChange={(...args) => {
                  const id = args.find((arg) => typeof arg === 'string');
                  if (id === '+') return addObject();
                  const target = workspace.objects.find((o) => o.id === id);
                  if (target) navigate(id, target.type === 'hotel' ? 'info' : 'apartments');
                }}
              />
            </div>
            <nav ref={sectionNav} className="cab-nav" aria-label="Разделы объекта">
              {sections.map((item) => (
                <a
                  key={item.id}
                  href={cabinetHash(objectId, item.id)}
                  aria-current={page === item.id ? 'page' : undefined}
                  onClick={() => {
                    setShipmentSelection([]);
                    if (profile.current) profile.current.open = false;
                  }}
                >
                  {item.label}
                </a>
              ))}
            </nav>
            {profileAllowed && (
              <details className="cab-profile" ref={profile}>
                <summary aria-label="Меню профиля">{workspace.account.initials}</summary>
                <div>
                  <strong>{workspace.account.displayName}</strong>
                  <BodyS>{workspace.account.roleLabels?.join(' + ')}</BodyS>
                  <a
                    href={cabinetHash(objectId, 'profile')}
                    onClick={() => {
                      profile.current.open = false;
                    }}
                  >
                    Мой профиль
                  </a>
                </div>
              </details>
            )}
          </div>
        </header>
      )}
      {notice && (
        <div className="cab-limit cab-notice">
          <Note role="status" text={notice} view="positive" size="s" />
        </div>
      )}
      {workspace && error && (
        <div className="cab-limit cab-notice">
          <Note role="alert" text={error} view="negative" />
        </div>
      )}
      {workspace?.canCreateObject && newObjectRevision !== null && (
        <AddObjectDialog
          api={api}
          identity={identity}
          revision={newObjectRevision}
          onClose={() => setNewObjectRevision(null)}
          onCreated={({ object: item }) => {
            setNewObjectRevision(null);
            navigate(item.id, item.type === 'hotel' ? 'info' : 'apartments');
          }}
        />
      )}
      {!workspace ? (
        <main>
          <H3 as="h1">Кабинет объекта</H3>
          {error ? (
            <>
              <Note role="alert" text={error} view="negative" />
              <Button text="Обновить данные" onClick={refresh} />
            </>
          ) : (
            <p role="status">Загрузка кабинета…</p>
          )}
        </main>
      ) : sectionAllowed && page === 'apartments' ? (
        <RegistrySection
          key={routeKey}
          api={api}
          workspace={workspace}
          onRefresh={refresh}
          onSwitchActor={switchActor}
          onTransfer={
            workspace.capabilities.shipments === 'write'
              ? (ids) => {
                  setShipmentSelection(ids);
                  navigate(objectId, 'shipments', { keepSelection: true });
                }
              : null
          }
        />
      ) : (
        <main key={routeKey} className="cab-section">
          <div className="page-toolbar">
            <BodyS className="cab-crumb">
              {object?.name || 'Кабинет'} /{' '}
              {sections.find((item) => item.id === page)?.label ||
                (page === 'profile' ? 'Мой профиль' : 'Раздел')}
            </BodyS>
            <Button view="secondary" size="s" text="Обновить данные" onClick={refresh} />
          </div>
          {page === 'profile' && profileAllowed ? (
            <ProfilePage {...pageProps} />
          ) : !sectionAllowed ? (
            <>
              <H3 as="h1">Раздел недоступен</H3>
              <BodyS>
                {workspace.screen?.hint || 'Выберите доступный объект и раздел в шапке кабинета.'}
              </BodyS>
            </>
          ) : page === 'users' ? (
            <UsersPage {...pageProps} />
          ) : page === 'info' ? (
            <ObjectInfoPage {...pageProps} />
          ) : page === 'templates' ? (
            <TemplatesPage {...ctx} />
          ) : (
            <ShipmentsPage
              {...ctx}
              objectName={object.name}
              initialSelection={shipmentSelection}
              onSelectionChange={setShipmentSelection}
            />
          )}
        </main>
      )}
    </>
  );
}
