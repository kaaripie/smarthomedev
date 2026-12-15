import { assemblyFinishMethodNames } from './assembly_finish/routes.ts';
import { technicianAccess } from './technician-access.ts';
import { changeWorkMethodNames } from './change_work/routes.ts';
import type { CabinetApi, CabinetWorkspace } from './api/types/index.ts';

/** Разбор hash-маршрута кабинета. */
export interface CabinetRoute {
  page: string;
  objectId?: string;
  apartmentId?: string;
}
/** Поля рабочего пространства, которыми ограничивается адаптер реестра. */
export type WorkspaceScope = Pick<CabinetWorkspace, 'selectedObjectId' | 'account' | 'role'>;
type ScopedMethod = (input?: Record<string, unknown>) => Promise<unknown>;

export function readCabinetRoute(hash: string): CabinetRoute {
  if (/^#\/objects\/[^/]+\/works\?/.test(hash)) hash = hash.split('?')[0];
  if (!hash || hash === '#' || hash === '#/') return { page: 'apartments' };
  const found = /^#\/objects\/([^/]+)\/([a-z]+)(?:\/([^/]+))?$/.exec(hash);
  if (found) {
    try {
      if (found[3] && found[2] !== 'apartments') return { page: 'unavailable' };
      return {
        objectId: decodeURIComponent(found[1]),
        page: found[2],
        ...(found[3] ? { apartmentId: decodeURIComponent(found[3]) } : {}),
      };
    } catch {
      /* Invalid URL. */
    }
  }
  return { page: 'unavailable' };
}
export const cabinetHash = (objectId: string, page: string) =>
  '#/objects/' + encodeURIComponent(objectId || '-') + '/' + page;

export function validateWorkspace(value: unknown): CabinetWorkspace {
  const dto = value as CabinetWorkspace | null;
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
    (dto.selectedObjectId &&
      !dto.objects.some((o: { id?: unknown }) => o.id === dto.selectedObjectId))
  ) {
    throw new Error('Некорректный ответ API кабинета');
  }
  return dto;
}

// Scope the original registry interface without changing its business flows. No query or
// command can reuse the previous object's identifiers after the workspace remounts.
export function registryForWorkspace(api: CabinetApi, workspace: WorkspaceScope): CabinetApi {
  const objectId = workspace.selectedObjectId;
  // Таблица методов собирается по именам; методы — те же, что у api, но с подставленным объектом.
  const source = api as unknown as Record<string, ScopedMethod | undefined>;
  const bound: Record<string, unknown> = {
    mode: api.mode,
    resetDemo: api.resetDemo,
    loadDemo: api.loadDemo,
    loadPairingDemo: api.loadPairingDemo,
  };
  for (const method of [
    'getApartmentArchive',
    'getApartmentWorkspace',
    'getWorkArchive',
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
    'startDevicePairing',
    'stopDevicePairing',
    'rejectPairedDevice',
    'removeExtraDevice',
    'demoEmitPairingDevice',
    'demoDeliverPairingEvent',
    'demoAddExtraDevice',
    'applyDeviceSettings',
    'sendDeviceCommand',
    'setDeviceCheck',
    'recordDeviceLabelPrint',
    'recordChannelFailure',
    'retryChannel',
    'demoDeviceEvent',
    'getDeviceOperation',
    ...assemblyFinishMethodNames,
    'getHeadBinding',
    'confirmSpeakerApp',
    'confirmSpeakerSerial',
    'reopenSpeakerSerial',
    'useServiceHub',
    'returnHeadDevice',
    'demoSpeakerPhrase',
    'demoRegisterServiceAccount',
    'demoCreateServiceHome',
    'demoAddServiceHub',
    'updateApartmentParams',
    'deleteApartment',
    'dismissLayoutNote',
    'getApartmentService',
    'createServiceRequest',
    'approveServiceRequest',
    'rejectServiceRequest',
    'withdrawServiceRequest',
    'startServiceWork',
    'completeServiceWork',
    'getManualReturn',
    'startManualReturn',
    'updateManualReturn',
    ...changeWorkMethodNames,
  ]) {
    // demo* (UC-06) есть только в демо-адаптере; в HTTP-режиме метод отсутствует.
    if (method.startsWith('demo') && typeof source[method] !== 'function') continue;
    bound[method] = (input?: Record<string, unknown>) => {
      // UI state belongs to this workspace; it must never select a principal, nor survive a login change.
      const payload: Record<string, unknown> = { ...input, objectId };
      if (
        (payload.actorId && payload.actorId !== workspace.account.id) ||
        (payload.role && payload.role !== workspace.role)
      ) {
        return Promise.reject(new Error('Контекст сессии изменился. Обновите кабинет.'));
      }
      delete payload.role;
      delete payload.actorId;
      if (api.mode === 'demo')
        Object.assign(payload, { actorId: workspace.account.id, role: workspace.role });
      // Метод из списка выше есть в адаптере (demo* отфильтрованы).
      return source[method]!(payload);
    };
  }
  bound.getRegistry = async () => {
    // objectId передаётся как есть (в т. ч. null без выбранного объекта).
    const data = await api.getRegistry({ objectId } as { objectId?: string });
    if (
      data.objectId !== objectId ||
      data.session?.actorId !== workspace.account.id ||
      data.session?.role !== workspace.role
    )
      throw new Error('Контекст сессии изменился. Обновите кабинет.');
    return { ...data, technician: technicianAccess(workspace, data) };
  };
  return bound as unknown as CabinetApi;
}
