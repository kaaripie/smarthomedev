import { useEffect, useState } from 'react';
import { workspaceMatches } from './api/assembly-workspace-contract.mjs';

export function useApartmentWorkspace(model, rowId, previous) {
  const {
    objectId,
    revision,
    session: { actorId, role },
  } = model.registry;
  const read = model.readWorkspace;
  const card = JSON.stringify([objectId, rowId, actorId, role, previous]);
  const scope = JSON.stringify([objectId, rowId, actorId, role, revision, previous]);
  const [last, setLast] = useState(null);
  useEffect(() => {
    let active = true;
    const request = { objectId, rowId, previous };
    read(request)
      .then((data) => {
        if (!active) return;
        if (data.revision !== revision || !workspaceMatches(data, request, { actorId, role }))
          throw Error('Данные квартиры изменились. Обновите карточку.');
        setLast({ scope, card, data });
      })
      .catch((error) => {
        if (active) setLast({ scope, error: error.message });
      });
    return () => {
      active = false;
    };
  }, [read, objectId, rowId, actorId, role, revision, previous, scope, card]);
  // При обновлении той же карточки не размонтируем сервисные диалоги и уведомления.
  // Между ревизиями сохраняется только признак разметки, не данные и не разрешения.
  return {
    ...(last?.scope === scope ? last : { scope }),
    hasComposition: last?.card === card ? last.data.hasComposition : undefined,
  };
}
