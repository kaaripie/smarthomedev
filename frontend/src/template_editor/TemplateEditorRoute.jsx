/**
 * Точка входа экрана редактора для оболочки main.jsx (маршрут #/objects/{objectId}/templates/{templateId}).
 * Данные — через общий applicationApi оболочки (демо-эмулятор ЛК или HTTP), без своего хранилища.
 * actor = { role, actorId?, displayName? } — как у прочих операций applicationApi.
 */
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { Button } from '@salutejs/sdds-serv';
import { templateEditorScenarioHooks } from '../scenarios/v8_12.mjs';
import { ScenariosTab } from '../scenarios/ScenariosTab.jsx';
import { ChecksTab } from '../scenarios/ChecksTab.jsx';
import { createTemplateEditorApplicationClient } from './application-methods.mjs';
import { TemplateEditorPage } from './TemplateEditorPage.jsx';
import { createLeaveGuard } from './leave-guard.mjs';

const ROUTE = /^#\/objects\/([^/]+)\/templates\/([^/?#]+)$/;

/** '#/objects/o1/templates/tdraft' → { objectId, templateId } | null */
export function parseTemplateEditorRoute(hash) {
  const m = ROUTE.exec(String(hash || ''));
  return m ? { objectId: decodeURIComponent(m[1]), templateId: decodeURIComponent(m[2]) } : null;
}
export const templateEditorHref = (objectId, templateId) =>
  '#/objects/' + encodeURIComponent(objectId) + '/templates/' + encodeURIComponent(templateId);

/** Вкладки области scenarios («Размещение» встроено в редактор). */
export function defaultRenderTab(tab, ctx) {
  const props = { ...ctx, onToast: ctx.toast };
  if (tab === 'scenarios') return <ScenariosTab {...props} />;
  if (tab === 'checks') return <ChecksTab {...props} />;
  return null;
}

/**
 * @param {{ route: {objectId, templateId}, application: object,
 *           actor: {role: string, actorId?: string, displayName?: string},
 *           onLeave?: () => void, onAction?: Function, availableActions?: string[],
 *           registerLeaveGuard?: (fn: () => string|null) => (() => void),
 *           showCrumbs?: boolean, renderTab?: Function }} props
 * registerLeaveGuard — единый блокировщик оболочки (например, createLeaveGuard().register):
 * оболочка сама спрашивает ДО смены аккаунта/роли/объекта и любой навигации; маршрут тогда
 * свой hashchange не ставит. onLeave не передан — кнопки «← Реестр квартир» нет (в 8.12 её нет,
 * уход — навигацией оболочки).
 */
export function TemplateEditorRoute({
  route,
  application,
  actor,
  onLeave,
  onAction,
  availableActions,
  registerLeaveGuard: shellGuard,
  showCrumbs,
  renderTab = defaultRenderTab,
}) {
  const { role, actorId, displayName } = actor;
  // Смена актора перечитывает экран: права и режим считает сервер.
  const api = useMemo(
    () =>
      createTemplateEditorApplicationClient(application, () => ({ role, actorId, displayName })),
    [application, role, actorId, displayName],
  );
  const local = useRef(null);
  local.current ||= createLeaveGuard();
  const registerLeaveGuard = useCallback(
    (fn) => {
      const releaseLocal = local.current.register(fn);
      const release = shellGuard?.(fn);
      return () => {
        release?.();
        releaseLocal();
      };
    },
    [shellGuard],
  );
  // Замена confirm() прототипа: тот же текст. С оболочкой вопрос задаёт она.
  const leave = () => {
    if (shellGuard || local.current.confirmLeave((text) => window.confirm(text))) onLeave();
  };
  useEffect(() => {
    if (shellGuard) return undefined;
    const onHash = (event) => {
      const text = local.current.message();
      if (text && !window.confirm(text)) {
        event.preventDefault?.();
        history.pushState(null, '', event.oldURL);
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [shellGuard]);
  return (
    <div className="te-route">
      {onLeave ? <Button size="s" view="clear" text="← Реестр квартир" onClick={leave} /> : null}
      <TemplateEditorPage
        key={route.objectId + '/' + route.templateId + '/' + role + '/' + (actorId || '')}
        api={api}
        objectId={route.objectId}
        templateId={route.templateId}
        onAction={onAction}
        availableActions={availableActions}
        showCrumbs={showCrumbs}
        renderTab={renderTab}
        registerLeaveGuard={registerLeaveGuard}
        scenario={templateEditorScenarioHooks}
      />
    </div>
  );
}
