import { useEffect, useState } from 'react';
import { workspaceMatches } from './api/assembly-workspace-contract.ts';
import type {
  ApartmentWorkspace,
  ApartmentWorkspaceRequest,
  RegistrySnapshot,
} from './api/types/index.ts';

/** Модель реестра (useRegistry): снимок и чтение карточки квартиры. */
export interface ApartmentWorkspaceModel {
  registry: Pick<RegistrySnapshot, 'objectId' | 'revision' | 'session'>;
  readWorkspace(request: ApartmentWorkspaceRequest): Promise<unknown>;
}
type WorkspaceEntry = {
  scope: string;
  card?: string;
  data?: ApartmentWorkspace;
  error?: string;
};

export function useApartmentWorkspace(
  model: ApartmentWorkspaceModel,
  rowId: string,
  previous?: boolean,
) {
  const {
    objectId,
    revision,
    session: { actorId, role },
  } = model.registry;
  const read = model.readWorkspace;
  const card = JSON.stringify([objectId, rowId, actorId, role, previous]);
  const scope = JSON.stringify([objectId, rowId, actorId, role, revision, previous]);
  const [last, setLast] = useState<WorkspaceEntry | null>(null);
  useEffect(() => {
    let active = true;
    // objectId снимка реестра открытого объекта задан всегда; workspaceMatches сверит его с ответом.
    const request = { objectId: objectId as string, rowId, previous };
    read(request)
      .then((data) => {
        if (!active) return;
        if (
          (data as { revision?: unknown }).revision !== revision ||
          !workspaceMatches(data, request, { actorId, role })
        )
          throw Error('Данные квартиры изменились. Обновите карточку.');
        setLast({ scope, card, data });
      })
      .catch((error: Error) => {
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
    // card записывается только вместе с data (успешное чтение).
    hasComposition: last?.card === card ? last.data!.hasComposition : undefined,
  };
}
