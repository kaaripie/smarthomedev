import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { createEditorSession } from './editor-session.mjs';

/**
 * Сеанс редактора для экрана. Сеанс пересоздаётся при смене шаблона/объекта/API.
 * @param {{api, objectId, templateId, scenariosUsing?, hasScenarioHint?}} options
 */
export function useTemplateEditor({
  api,
  objectId,
  templateId,
  scenariosUsing,
  hasScenarioHint,
  scenarioErrors,
}) {
  const session = useMemo(
    () =>
      createEditorSession({
        api,
        objectId,
        templateId,
        scenariosUsing,
        hasScenarioHint,
        scenarioErrors,
      }),
    [api, objectId, templateId, scenariosUsing, hasScenarioHint, scenarioErrors],
  );
  useEffect(() => {
    session.load();
  }, [session]);
  const state = useSyncExternalStore(
    session.subscribe,
    () => session.state,
    () => session.state,
  );
  return { session, state };
}
