import { useCabinetNotify, NegativeNotice } from './notify.jsx';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Avatar, BodyS, Button, Dropdown, H3, Select } from '@salutejs/sdds-serv';
import { SELECT_LIST_PROPS } from './ui/select-list.ts';
import { ErrorBoundary } from './ui/ErrorBoundary.jsx';
import { applicationApi } from './api/application.ts';
import { demoBuild } from './build-mode.ts';
import { DemoAccountBar, DemoResetMenu } from './demo/DemoControls.jsx';
import { cabinetHash, readCabinetRoute, validateWorkspace } from './cabinet-route.ts';
import { leaveConfirmed, releaseIfConfirmed, setLeaveGuard } from './leave-guard.ts';
import { ShipmentsPage } from './shipments_service/ShipmentsPage.jsx';
import { TemplatesSection } from './templates/TemplatesSection.jsx';
import { WorkArchivePage } from './archive/WorkArchive.jsx';
import { parseTemplateEditorRoute } from './template_editor/TemplateEditorRoute.jsx';
import { AllPeoplePage } from './users_object/AllPeoplePage.jsx';
import { UsersPage } from './users_object/UsersPage.jsx';
import { AddObjectDialog, ObjectInfoPage } from './users_object/ObjectInfoPage.jsx';
import { objectLifecycleTexts } from './users_object/object-lifecycle.ts';
import { ProfilePage } from './users_object/ProfilePage.jsx';
import './cabinet.css';

const available = new Set(['apartments', 'templates', 'shipments', 'works', 'users', 'info']);
const api = applicationApi;
const isDemo = demoBuild && api.mode === 'demo';
// Версия шаблона открывается внутри раздела «Шаблоны»; разбор адреса – один, из template_editor.
function readRoute(hash) {
  const editor = parseTemplateEditorRoute(hash);
  return editor ? { ...editor, page: 'templates' } : readCabinetRoute(hash);
}

export function Cabinet({ RegistrySection }) {
  const [route, setRoute] = useState(() => readRoute(location.hash));
  const [detail, setDetail] = useState(() => readCabinetRoute(location.hash).apartmentId);
  const identityChanged = useRef(false);
  const [workspace, setWorkspace] = useState(null);
  const [error, setError] = useState('');
  const notify = useCabinetNotify();
  const [tick, setTick] = useState(0);
  const [accounts, setAccounts] = useState([]);
  const [busy, setBusy] = useState(false);
  const [newObjectRevision, setNewObjectRevision] = useState(null);
  const [shipmentSelection, setShipmentSelection] = useState([]);
  const epoch = useRef(0);
  const reconcile = useRef(false);
  const sectionNav = useRef(null);
  const keyboardTarget = useRef('');
  useEffect(() => {
    const nav = sectionNav.current;
    const link = nav?.querySelector('[aria-current="page"]');
    // The header remounts while loading. Restore only the activated keyboard link,
    // never a mouse visit, unrelated new focus, or a now-unavailable destination.
    if (workspace && keyboardTarget.current) {
      if (link?.hash === keyboardTarget.current && document.activeElement === document.body) {
        link.focus({ preventScroll: true });
      }
      keyboardTarget.current = '';
    }
    if (!link) return;
    const align = () => {
      if (!link.isConnected || nav.scrollWidth <= nav.clientWidth) return;
      const box = nav.getBoundingClientRect();
      const current = link.getBoundingClientRect();
      if (current.right > box.right) nav.scrollLeft += Math.ceil(current.right - box.right);
      else if (current.left < box.left) nav.scrollLeft -= Math.ceil(box.left - current.left);
    };
    align();
    // Both resizing the window and loading the webfont can shift the visible link.
    const observer = new ResizeObserver(align);
    observer.observe(nav);
    observer.observe(link);
    document.fonts.ready.then(align);
    return () => observer.disconnect();
  }, [workspace, route.page]);
  const refresh = useCallback(() => {
    reconcile.current = true;
    epoch.current++;
    setWorkspace(null);
    setTick((v) => v + 1);
  }, []);
  function navigate(objectId, page, { keepSelection = false } = {}) {
    // Переходы внутри кабинета спрашивают до смены адреса: при отказе история не меняется.
    if (!releaseIfConfirmed()) return;
    if (!keepSelection) setShipmentSelection([]);
    const hash = cabinetHash(objectId, page);
    if (location.hash !== hash) location.hash = hash;
    else {
      identityChanged.current = false;
      refresh();
    }
  }
  useEffect(() => {
    const change = (event) => {
      // Вопрос задаётся до перемонтирования раздела: иначе экран с черновиком исчезнет раньше.
      // Сюда доходят «назад»/«вперёд» браузера и ручная правка адреса (ссылки кабинета спрашивают
      // раньше). При отказе возвращаем адрес новой записью: «назад» снова задаст вопрос.
      if (!leaveConfirmed()) {
        history.pushState(null, '', event.oldURL);
        return;
      }
      const next = readRoute(location.hash);
      const prev = readCabinetRoute(new URL(event.oldURL).hash);
      if (
        !identityChanged.current &&
        prev.page === 'works' &&
        next.page === 'works' &&
        prev.objectId === next.objectId
      )
        return;
      setDetail(next.apartmentId);
      // Переход внутри квартир не должен сбрасывать выбор, фильтры и фокус реестра.
      if (
        !identityChanged.current &&
        prev.page === 'apartments' &&
        next.page === prev.page &&
        prev.objectId === next.objectId &&
        (prev.apartmentId || next.apartmentId)
      )
        return;
      identityChanged.current = false;
      epoch.current++;
      setWorkspace(null);
      setNewObjectRevision(null);
      setError('');
      setRoute(next);
    };
    const click = (event) => {
      const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
      if (!link || event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (link.getAttribute('href') === location.hash) return;
      if (releaseIfConfirmed()) return;
      // Отказ: ни перехода, ни побочных действий обработчиков ссылки.
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('hashchange', change);
    document.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('hashchange', change);
      document.removeEventListener('click', click, true);
    };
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
    // Сначала вопрос о черновике: при отказе аккаунт не меняется и черновик остаётся на экране.
    if (!releaseIfConfirmed()) return;
    setBusy(true);
    setError('');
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
      identityChanged.current = true;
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
    if (!releaseIfConfirmed()) return;
    setBusy(true);
    try {
      await api.resetDemo();
      setShipmentSelection([]);
      notify('Демоданные сброшены', { view: 'positive' });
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
  const allPeopleAllowed = workspace?.profileMenu.some((item) => item.id === 'allpeople');
  const sectionAllowed = sections.some((item) => item.id === route.page);
  const page = route.page;
  const templateDetailId = route.objectId === objectId ? route.templateId : undefined;
  const templateList = sectionAllowed && page === 'templates' && !templateDetailId;
  const identity = workspace ? { role: workspace.role, actorId: workspace.account.id } : {};
  const pageProps = {
    onRefresh: refresh,
    api,
    identity,
    objectId,
    onChanged: (result) => {
      notify(result.changedIds ? 'Состав команды обновлён' : 'Данные объекта сохранены', {
        view: 'positive',
      });
      refresh();
    },
  };
  const openAllPeople = () => navigate(objectId, 'allpeople');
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
                {...SELECT_LIST_PROPS}
                aria-label="Выбор объекта"
                size="s"
                disabled={busy || (!workspace.objects.length && !workspace.canCreateObject)}
                value={objectId || ''}
                placeholder={workspace.objectPlaceholder || 'Выберите объект'}
                items={[
                  ...workspace.objects.map((o) => ({
                    value: o.id,
                    label: o.archived ? objectLifecycleTexts.archivedOption(o.name) : o.name,
                  })),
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
                  onClick={(event) => {
                    if (
                      event.detail === 0 &&
                      !event.metaKey &&
                      !event.ctrlKey &&
                      !event.shiftKey &&
                      !event.altKey &&
                      event.currentTarget.hash !== location.hash
                    ) {
                      keyboardTarget.current = event.currentTarget.hash;
                    }
                    setShipmentSelection([]);
                  }}
                >
                  {item.label}
                </a>
              ))}
            </nav>
            {profileAllowed && (
              <div className="cab-profile">
                <Dropdown
                  key={workspace.account.id}
                  size="s"
                  trigger="click"
                  placement="bottom-end"
                  items={workspace.profileMenu.map((item) => ({
                    value: item.id,
                    label: item.label,
                  }))}
                  beforeList={
                    <div className="cab-menu-description">
                      <strong>{workspace.account.displayName}</strong>
                      <BodyS>{workspace.account.roleLabels?.join(' + ')}</BodyS>
                    </div>
                  }
                  onItemSelect={(item) => navigate(objectId, item.value)}
                >
                  <Avatar
                    size="m"
                    shape="circled"
                    tabIndex={0}
                    aria-label="Меню профиля"
                    customText={workspace.account.initials}
                  />
                </Dropdown>
              </div>
            )}
          </div>
        </header>
      )}
      {workspace && <NegativeNotice text={error} />}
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
              <NegativeNotice text={error} />
              <Button size="s" view="secondary" text="Обновить данные" onClick={refresh} />
            </>
          ) : (
            <p role="status">Загрузка кабинета…</p>
          )}
        </main>
      ) : sectionAllowed && page === 'apartments' ? (
        <ErrorBoundary key={routeKey} scope="page">
          <RegistrySection
            key={routeKey}
            api={api}
            workspace={workspace}
            detail={detail}
            onOpenApartment={(id) => {
              const list = cabinetHash(objectId, 'apartments');
              if (location.hash !== list) history.replaceState(null, '', list);
              history.pushState({ fromRegistry: true }, '', list + '/' + encodeURIComponent(id));
              setDetail(id);
            }}
            onCloseApartment={() => {
              if (history.state?.fromRegistry) history.back();
              else {
                history.replaceState(null, '', cabinetHash(objectId, 'apartments'));
                setDetail(undefined);
              }
            }}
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
        </ErrorBoundary>
      ) : (
        <main key={routeKey} className="cab-section">
          <ErrorBoundary scope="page">
            {!templateList &&
              !(sectionAllowed && ['shipments', 'works', 'info', 'users'].includes(page)) &&
              !(allPeopleAllowed && page === 'allpeople') && (
                <div className="page-toolbar">
                  <BodyS className="cab-crumb">
                    {object?.name || 'Кабинет'} /{' '}
                    {sections.find((item) => item.id === page)?.label ||
                      workspace.profileMenu.find((item) => item.id === page)?.label ||
                      'Раздел'}
                  </BodyS>
                  {!(profileAllowed && page === 'profile') && (
                    <Button view="secondary" size="s" text="Обновить данные" onClick={refresh} />
                  )}
                </div>
              )}
            {page === 'profile' && profileAllowed ? (
              <ProfilePage
                {...pageProps}
                onOpenAllPeople={allPeopleAllowed ? openAllPeople : null}
              />
            ) : page === 'allpeople' && allPeopleAllowed ? (
              <AllPeoplePage {...pageProps} />
            ) : sectionAllowed && page === 'works' ? (
              <WorkArchivePage {...pageProps} />
            ) : !sectionAllowed ? (
              <>
                <H3 as="h1">Раздел недоступен</H3>
                <BodyS>
                  {workspace.screen?.hint || 'Выберите доступный объект и раздел в шапке кабинета.'}
                </BodyS>
              </>
            ) : page === 'users' ? (
              <UsersPage {...pageProps} onOpenAllPeople={allPeopleAllowed ? openAllPeople : null} />
            ) : page === 'info' ? (
              <ObjectInfoPage
                {...pageProps}
                onArchived={(result) => {
                  notify(result.message, { view: 'positive' });
                  refresh();
                }}
                onRemoved={(result) => {
                  notify(result.message, { view: 'positive' });
                  // Р-04: удалённого объекта больше нет – переход на первый доступный.
                  const next = workspace.objects.find((item) => item.id !== result.objectId);
                  navigate(next?.id || '', next?.type === 'hotel' ? 'info' : 'apartments');
                }}
              />
            ) : page === 'templates' ? (
              <TemplatesSection
                {...ctx}
                templateId={templateDetailId}
                onRefresh={refresh}
                listHash={cabinetHash(objectId, 'templates')}
                registerLeaveGuard={setLeaveGuard}
              />
            ) : (
              <ShipmentsPage
                {...ctx}
                onRefresh={refresh}
                objectName={object.name}
                initialSelection={shipmentSelection}
                onSelectionChange={setShipmentSelection}
              />
            )}
          </ErrorBoundary>
        </main>
      )}
    </>
  );
}
