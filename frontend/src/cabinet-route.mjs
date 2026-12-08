export function readCabinetRoute(hash) {
  if (!hash || hash === '#' || hash === '#/') return { page: 'apartments' };
  const found = /^#\/objects\/([^/]+)\/([a-z]+)$/.exec(hash);
  if (found) {
    try {
      return { objectId: decodeURIComponent(found[1]), page: found[2] };
    } catch {
      /* Invalid URL. */
    }
  }
  return { page: 'unavailable' };
}
export const cabinetHash = (objectId, page) =>
  '#/objects/' + encodeURIComponent(objectId || '-') + '/' + page;

export function validateWorkspace(dto) {
  if (
    !dto ||
    !dto.account ||
    !dto.account.id ||
    typeof dto.account.active !== 'boolean' ||
    !Array.isArray(dto.objects) ||
    !Array.isArray(dto.sections) ||
    !Array.isArray(dto.profileMenu) ||
    !dto.capabilities ||
    !dto.role ||
    (dto.selectedObjectId && !dto.objects.some((o) => o.id === dto.selectedObjectId))
  ) {
    throw new Error('Некорректный ответ API кабинета');
  }
  return dto;
}

// Scope the original registry interface without changing its business flows. No query or
// command can reuse the previous object's identifiers after the workspace remounts.
export function registryForWorkspace(api, workspace) {
  const objectId = workspace.selectedObjectId;
  const bound = { mode: api.mode, resetDemo: api.resetDemo, loadDemo: api.loadDemo };
  for (const method of [
    'checkShipment',
    'previewAssignment',
    'assign',
    'previewTemplateVersionDecision',
    'decideTemplateVersion',
    'takeAvailableApartment',
    'startAssembly',
    'changeWorkSession',
    'confirmHeadIdentity',
    'confirmHeadMarking',
    'recordHeadCheck',
    'suggestApartmentExternalId',
    'createApartment',
    'previewApartmentImport',
    'commitApartmentImport',
    'dismissLayoutNote',
  ]) {
    bound[method] = (input) => api[method]({ ...input, objectId });
  }
  bound.getRegistry = async () => {
    const data = await api.getRegistry({ objectId });
    if (
      data.objectId !== objectId ||
      data.session?.actorId !== workspace.account.id ||
      data.session?.role !== workspace.role
    )
      throw new Error('Контекст сессии изменился. Обновите кабинет.');
    return data;
  };
  return bound;
}
