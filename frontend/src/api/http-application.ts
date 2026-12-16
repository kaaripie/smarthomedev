import type { Role, Row, Template } from '../types/domain.ts';
import type { RegistryResponse, RegistrySnapshot } from './types/registry.ts';
import type { Session, SessionResponse } from './types/session.ts';
import type { ApiCallOptions, CabinetApi, DeviceOperationStatus } from './types/cabinet-api.ts';
import type { ApartmentWorkspaceRequest } from './types/assembly-workspace.ts';
import { usersObjectRoutes } from '../users_object/routes.ts';
import { archiveResponseMatches } from '../archive/work-records.ts';
import { engineerCapable } from '../users_object/rules.ts';
import { returnViewMatches } from '../returns/contract.ts';
import { shipmentRoutes } from '../shipments_service/shipment-routes.ts';
import { templateApplicationRoutes } from '../templates/routes.ts';
import { assemblyFinishRoutes } from '../assembly_finish/routes.ts';
import { createAssemblyFinishHttpFiles } from '../assembly_finish/http-files.ts';
import { templateEditorApplicationRoutes } from '../template_editor/routes.ts';
import { headBindingRoutes } from './head-binding.ts';
import { registryRowAllowed, registryRowFields } from './registry-row-contract.ts';
import { archiveMatches } from '../archive/contract.ts';
import { workspaceMatches } from './assembly-workspace-contract.ts';
import {
  serviceCommandMatches,
  serviceViewMatches,
} from '../shipments_service/service-contract.ts';
import { serviceRequestRoutes } from '../shipments_service/service-routes.ts';
import { staffInvitationResponseMatches } from './staff-invitation-contract.ts';
import { residentInvitationRoutes } from '../resident/routes.ts';
import { changeWorkRoutes } from '../change_work/routes.ts';

const record = (value: unknown): value is Record<string, unknown> =>
  (value && typeof value === 'object' && !Array.isArray(value)) as boolean;
const text = (value: unknown): value is string =>
  typeof value === 'string' && Boolean(value.trim());
const revision = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;

export const applicationRoutes = Object.freeze({
  getApartmentArchive: '/archive/apartment',
  getApartmentWorkspace: '/apartments/workspace',
  getWorkArchive: '/archive/work',
  ...usersObjectRoutes,
  ...shipmentRoutes,
  ...serviceRequestRoutes,
  ...templateApplicationRoutes,
  ...assemblyFinishRoutes,
  ...templateEditorApplicationRoutes,
  ...headBindingRoutes,
  ...residentInvitationRoutes,
  ...changeWorkRoutes,
  previewAssignment: '/previews/assignment',
  previewTemplateVersionDecision: '/previews/template-version',
  assign: '/commands/assign',
  decideTemplateVersion: '/commands/decide-template-version',
  takeAvailableApartment: '/commands/take-apartment',
  startAssembly: '/commands/start-assembly',
  changeWorkSession: '/commands/change-work-session',
  confirmHeadIdentity: '/commands/confirm-head-identity',
  confirmHeadMarking: '/commands/confirm-head-marking',
  recordHeadCheck: '/commands/record-head-check',
  suggestApartmentExternalId: '/previews/apartment-external-id',
  previewApartmentImport: '/previews/apartment-import',
  getReturnToWork: '/previews/return-to-work',
  returnToWork: '/commands/return-to-work',
  createApartment: '/commands/create-apartment',
  commitApartmentImport: '/commands/import-apartments',
  updateApartmentParams: '/commands/update-apartment-params',
  deleteApartment: '/commands/delete-apartment',
  startDevicePairing: '/commands/start-device-pairing',
  stopDevicePairing: '/commands/stop-device-pairing',
  rejectPairedDevice: '/commands/reject-paired-device',
  removeExtraDevice: '/commands/remove-extra-device',
  applyDeviceSettings: '/commands/apply-device-settings',
  sendDeviceCommand: '/commands/send-device-command',
  setDeviceCheck: '/commands/set-device-check',
  recordDeviceLabelPrint: '/commands/record-device-label-print',
  recordChannelFailure: '/commands/record-channel-failure',
  retryChannel: '/commands/retry-channel',
});

export const OPERATION_STATUSES = Object.freeze([
  'running',
  'applied',
  'interrupted',
  'unknown',
  'superseded',
] as const);

// Операции эмулятора: только demo-сборка, в HTTP-режиме всегда DEMO_DISABLED.
export const demoOperations = Object.freeze([
  'resetDemo',
  'loadDemo',
  'loadPairingDemo',
  'demoEmitPairingDevice',
  'demoDeliverPairingEvent',
  'demoAddExtraDevice',
  'listDemoAccounts',
  'switchDemoAccount',
  'demoDeviceEvent',
] as const);

export class ApplicationApiError extends Error {
  code: string;
  status: number;
  outcomeUnknown: boolean;
  reason?: unknown;
  details?: unknown;
  constructor(code: string, message: string, { status = 0, outcomeUnknown = false } = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.outcomeUnknown = outcomeUnknown;
  }
}

const contractError = () => new ApplicationApiError('CONTRACT', 'Некорректный ответ API кабинета');
const unknownOutcome = (status = 0) =>
  new ApplicationApiError(
    'OUTCOME_UNKNOWN',
    'Результат операции неизвестен. Обновите данные перед следующим действием.',
    { status, outcomeUnknown: true },
  );

function entities(value: unknown) {
  return (
    Array.isArray(value) &&
    value.every((item) => record(item) && text(item.id)) &&
    new Set(value.map((item) => item.id)).size === value.length
  );
}

// rows[].layoutNotices (proto layoutNoticeHTML): необязательно; застройщику – всегда пусто.
function validLayoutNotices(row: Row, role: Role) {
  const list = row.layoutNotices;
  if (list === undefined) return true;
  if (!Array.isArray(list)) return false;
  if (['dev', 'manager'].includes(role) && list.length) return false;
  return list.every(
    (item) =>
      record(item) &&
      item.rowId === row.id &&
      text(item.title) &&
      typeof item.text === 'string' &&
      (item.kind === 'pending'
        ? item.action === undefined && Boolean(row.sealed || row.shipped)
        : item.kind === 'updated' &&
          text(item.action) &&
          text(item.at) &&
          !Number.isNaN(Date.parse(item.at)) &&
          Array.isArray(item.summary) &&
          item.summary.every((line) => typeof line === 'string') &&
          !row.sealed &&
          !row.shipped),
  );
}

export function validateRegistry(
  value: unknown,
  session: Pick<Session, 'actorId' | 'role' | 'roles'>,
): RegistryResponse {
  // Формы полей проверяются ниже до использования; при нарушении — CONTRACT.
  const body = value as RegistryResponse;
  if (
    !record(body) ||
    !revision(body.revision) ||
    !entities(body.rows) ||
    !entities(body.templates) ||
    !entities(body.workers) ||
    !record(body.roles) ||
    !record(body.stages) ||
    !record(body.capabilities) ||
    !text(body.roles[session.role]) ||
    !record(body.capabilities[session.role])
  ) {
    throw contractError();
  }
  const rights = body.capabilities[session.role];
  const engineer = !['dev', 'manager'].includes(session.role) && engineerCapable(session);
  if (
    typeof rights.template !== 'boolean' ||
    typeof rights.worker !== 'boolean' ||
    // UC-02: старый backend может не передавать apartments; иное значение, кроме boolean, — нарушение.
    (rights.apartments !== undefined && typeof rights.apartments !== 'boolean') ||
    // Флаг реестра не подменяет инженерную роль подтверждённой сессии.
    (rights.apartments === true && !engineer) ||
    // Решение инженера по версии: необязательный boolean (нет флага — только чтение).
    (rights.versionDecision !== undefined && typeof rights.versionDecision !== 'boolean') ||
    (['dev', 'manager'].includes(session.role) &&
      (rights.versionDecision === true || rights.template === true)) ||
    // «Параметры квартиры»: необязательный boolean. true — только вместе с правом инженера
    // (capabilities.apartments), никогда застройщику и никогда квартире у жителя.
    body.rows.some(
      (row) =>
        (row.paramsEditable !== undefined && typeof row.paramsEditable !== 'boolean') ||
        (row.paramsEditable === true &&
          (!engineer || rights.apartments !== true || row.resident === true)),
    ) ||
    (rights.commission !== undefined && typeof rights.commission !== 'boolean') ||
    body.rows.some((row) => !['string', 'number'].includes(typeof row.number)) ||
    (['dev', 'manager'].includes(session.role) && body.rows.some((row) => row.shipped !== true)) ||
    body.workers.some((worker) => !text(worker.name)) ||
    (session.role === 'tech' && !body.workers.some((worker) => worker.id === session.actorId))
  ) {
    throw contractError();
  }
  // UC-07/UC-08: рабочая телеметрия только по квартирам ответа, ключ поиска — объект ответа;
  // внешней стороне (dev/manager) телеметрия сборки не положена. Иначе — fail closed.
  const external = ['dev', 'manager'].includes(session.role);
  // Контракт строки по стороне/состоянию: лишний ключ или вложенные данные сверх allowlist
  // (bound, deviceBindings, pairingHistory, deviceChecks, токены операций) — fail closed.
  if (body.rows.some((row) => !registryRowAllowed(row, { external }))) throw contractError();
  const rowById = new Map(body.rows.map((row) => [row.id, row]));
  if (
    body.rows.some(
      (row) =>
        row.deviceSettingsUnknown !== undefined || (external && row.deviceOperation !== undefined),
    )
  ) {
    throw contractError();
  }
  if (body.pairingSearches !== undefined) {
    if (!record(body.pairingSearches)) throw contractError();
    if (external && Object.keys(body.pairingSearches).length) throw contractError();
    for (const [obj, item] of Object.entries(body.pairingSearches)) {
      if (
        !record(item) ||
        !text(item.id) ||
        !text(item.rowId) ||
        !text(item.head) ||
        typeof item.active !== 'boolean' ||
        item.obj !== obj ||
        (body.objectId !== undefined && obj !== body.objectId) ||
        rowById.get(item.rowId)?.obj !== obj ||
        // Поиск сопряжения — только рабочей строки интегратора (не «У жителя»).
        registryRowFields(rowById.get(item.rowId) as Row, { external }) ||
        'actorId' in item
      ) {
        throw contractError();
      }
    }
  }
  // UC-08: {rowId: {code: {status:'unresolved', deviceId}}}; deviceId — текущая привязка строки.
  if (body.settingsDebts !== undefined) {
    if (!record(body.settingsDebts)) throw contractError();
    if (external && Object.keys(body.settingsDebts).length) throw contractError();
    for (const [rowId, debts] of Object.entries(body.settingsDebts)) {
      const row = rowById.get(rowId);
      if (!row || registryRowFields(row, { external }) || !record(debts)) throw contractError();
      for (const [code, item] of Object.entries(debts)) {
        if (
          !record(item) ||
          Object.keys(item).some((key) => key !== 'status' && key !== 'deviceId') ||
          item.status !== 'unresolved' ||
          !text(item.deviceId) ||
          (row.bound as Record<string, unknown> | undefined)?.[code] !== item.deviceId
        ) {
          throw contractError();
        }
      }
    }
  }
  // UC-18 × UC-08: {rowId: {active: true}} — одна позитивная capability только для своей
  // рабочей строки наладчика с зеркалом сервиса. Право — существующий rights.commission
  // (грант наладчика объекта, в т. ч. совмещённый РП+наладчик), не основная роль сессии.
  // Иным сторонам/строкам — пусто; лишние ключи, false, id заявки — fail closed (CONTRACT).
  if (body.serviceContexts !== undefined) {
    if (!record(body.serviceContexts)) throw contractError();
    const entries = Object.entries(body.serviceContexts);
    if (entries.length && (external || rights.commission !== true)) throw contractError();
    for (const [rowId, item] of entries) {
      const row = rowById.get(rowId);
      if (
        !row ||
        registryRowFields(row, { external }) ||
        row.resident ||
        row.shipped !== true ||
        row.worker !== session.actorId ||
        !body.workers.some((worker) => worker.id === session.actorId) ||
        row.workCase?.kind !== 'service' ||
        !text(row.workCase.serviceId) ||
        row.workCase.workerId !== session.actorId ||
        !record(item) ||
        Object.keys(item).length !== 1 ||
        item.active !== true
      ) {
        throw contractError();
      }
    }
  }
  for (const row of body.rows) {
    if (!validLayoutNotices(row, session.role)) throw contractError();
    // Токены команд сборки (uiTokens) нужны только рабочей строке интегратора; внешнему
    // реестру и строке «У жителя» они не положены (registry-row-contract).
    if (registryRowFields(row, { external })) continue;
    const snapshot: Template | undefined =
      row.snapshot || body.templates.find((item) => item.id === row.tpl);
    if (!Array.isArray(snapshot?.positions) || !snapshot.positions.length) continue;
    const tokens = row.uiTokens as Record<string, unknown> | undefined;
    const heads = snapshot.positions.filter((item) => item?.type?.startsWith('head-'));
    const checks = snapshot.headCheckPlan?.checks || [];
    if (
      !record(tokens) ||
      !text(tokens.manifest) ||
      !record(tokens.heads) ||
      !record(tokens.checks) ||
      heads.some((item) => !text((tokens.heads as Record<string, unknown>)[item.code])) ||
      !Array.isArray(checks) ||
      checks.some(
        (item: unknown) =>
          !record(item) || !text((tokens.checks as Record<string, unknown>)[item.id as string]),
      )
    ) {
      throw contractError();
    }
  }
  return body;
}

const absentOr = (value: unknown, check: (value: unknown) => boolean) =>
  value === undefined || check(value);

function assignmentItem(value: unknown) {
  return (
    record(value) &&
    text(value.id) &&
    absentOr(value.eligible, (v) => typeof v === 'boolean') &&
    absentOr(value.reason, (v) => typeof v === 'string') &&
    absentOr(value.number, (v) => typeof v === 'string' || typeof v === 'number')
  );
}

// Ответ previewAssignment: revision обязательна, прочие поля – если пришли.
function assignmentPreviewMatches(
  result: Record<string, unknown>,
  payload: Record<string, unknown>,
  session: Pick<Session, 'role'>,
) {
  return (
    revision(result.revision) &&
    absentOr(result.role, (v) => v === session.role) &&
    absentOr(result.kind, (v) => v === payload.kind) &&
    absentOr(result.items, (v) => Array.isArray(v) && v.every(assignmentItem))
  );
}

// Ответ assign: changedIds – подмножество запрошенных ids, skipped – строки предпросмотра.
function assignmentResultMatches(
  result: Record<string, unknown>,
  payload: Record<string, unknown>,
) {
  const ids = Array.isArray(payload.ids) ? payload.ids : [];
  return (
    absentOr(
      result.changedIds,
      (v) => Array.isArray(v) && v.every((id) => text(id) && ids.includes(id)),
    ) && absentOr(result.skipped, (v) => Array.isArray(v) && v.every(assignmentItem))
  );
}

function apiBase(value: unknown) {
  if (!text(value)) throw new ApplicationApiError('CONFIG', 'Не задан адрес API кабинета');
  const relative = value.startsWith('/') && !value.startsWith('//');
  let parsed: URL;
  try {
    parsed = new URL(value, 'http://localhost');
  } catch {
    throw new ApplicationApiError('CONFIG', 'Некорректный адрес API кабинета');
  }
  if (
    (!relative && !/^https?:\/\//.test(value)) ||
    value.includes('\\') ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    !['http:', 'https:'].includes(parsed.protocol)
  ) {
    throw new ApplicationApiError(
      'CONFIG',
      'Используйте HTTP(S) URL или путь без query и секретов',
    );
  }
  return value.replace(/\/+$/, '');
}

export interface HttpApplicationApiOptions {
  baseUrl?: unknown;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createHttpApplicationApi({
  baseUrl = '/api/cabinet/v1',
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
}: HttpApplicationApiOptions = {}): CabinetApi {
  const base = apiBase(baseUrl);
  if (typeof fetchImpl !== 'function' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new ApplicationApiError('CONFIG', 'Некорректная конфигурация HTTP-клиента');
  }
  let session: SessionResponse | null = null;
  let uncertain = false;

  async function request(
    path: string,
    { payload, mutation = false }: { payload?: Record<string, unknown>; mutation?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (payload !== undefined) {
        headers['Content-Type'] = 'application/json';
        // Сессия принята до любого запроса с телом (adoptSession в вызывающем коде).
        headers['X-CSRF-Token'] = session!.csrfToken;
      }
      const response = await fetchImpl(`${base}${path}`, {
        method: payload === undefined ? 'GET' : 'POST',
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
        headers,
        signal: controller.signal,
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      });
      if (response.status === 401) {
        session = null;
        throw new ApplicationApiError('AUTH_REQUIRED', 'Требуется вход в систему', { status: 401 });
      }
      if (!response.ok) {
        if (mutation && (response.status >= 500 || response.status === 408)) {
          throw unknownOutcome(response.status);
        }
        const codes: Record<number, string> = {
          403: 'FORBIDDEN',
          404: 'NOT_FOUND',
          409: 'CONFLICT',
          422: 'VALIDATION',
        };
        let error: { message?: unknown; reason?: unknown; details?: unknown } | null;
        try {
          error = (await response.json()).error;
        } catch {
          error = null;
        }
        throw Object.assign(
          new ApplicationApiError(
            (response.status === 422 && error?.reason === 'INSTALLER_REQUIRED') ||
            (response.status === 409 && error?.reason === 'INSTALLER_LOCKED')
              ? (error!.reason as string)
              : codes[response.status] || 'HTTP',
            text(error?.message) ? error!.message : `Ошибка API кабинета: ${response.status}`,
            { status: response.status },
          ),
          { reason: error?.reason, details: error?.details },
        );
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw mutation ? unknownOutcome(response.status) : contractError();
      }
      if (!record(body)) throw mutation ? unknownOutcome(response.status) : contractError();
      return body;
    } catch (error) {
      if (error instanceof ApplicationApiError) throw error;
      throw mutation
        ? unknownOutcome()
        : new ApplicationApiError('NETWORK', 'API кабинета недоступен');
    } finally {
      clearTimeout(timer);
    }
  }

  function adoptSession(next: unknown): Session {
    if (
      !record(next) ||
      !text(next.actorId) ||
      !text(next.role) ||
      (next.roles !== undefined &&
        (!Array.isArray(next.roles) ||
          !next.roles.every(text) ||
          !next.roles.includes(next.role))) ||
      !text(next.displayName) ||
      !text(next.csrfToken)
    ) {
      session = null;
      throw contractError();
    }
    session = next as unknown as SessionResponse;
    return {
      actorId: next.actorId,
      role: next.role as Role,
      ...(next.roles !== undefined && { roles: [...(next.roles as Role[])] }),
      displayName: next.displayName,
    };
  }

  const api: Record<string, unknown> = {
    mode: 'http',
    async getRegistry({ objectId }: { objectId?: string } = {}): Promise<RegistrySnapshot> {
      const body = await request(
        '/registry' + (objectId ? '?objectId=' + encodeURIComponent(objectId) : ''),
      );
      const identity = adoptSession(body.session);
      const registry = validateRegistry(body, identity);
      if (
        objectId &&
        (registry.objectId !== objectId ||
          registry.rows.some((row) => row.obj && row.obj !== objectId))
      )
        throw contractError();
      uncertain = false;
      return { ...registry, session: identity, apiMode: 'http' };
    },
    // Пассивное чтение статуса долгой операции УД (UC-08): GET без изменения неопределённости,
    // без снимка реестра. Решение о завершении принимает только сервер.
    async getDeviceOperation({
      rowId,
      operationId,
    }: { rowId?: unknown; operationId?: unknown } = {}): Promise<DeviceOperationStatus> {
      if (!text(rowId) || !text(operationId)) {
        throw new ApplicationApiError('VALIDATION', 'Некорректный запрос операции');
      }
      if (!session) adoptSession(await request('/session'));
      const body = await request(
        `/device-operations/${encodeURIComponent(rowId)}/${encodeURIComponent(operationId)}`,
      );
      if (
        !OPERATION_STATUSES.includes(body.status as DeviceOperationStatus['status']) ||
        !revision(body.revision)
      ) {
        throw contractError();
      }
      return {
        rowId,
        operationId,
        status: body.status as DeviceOperationStatus['status'],
        pauseRequested: body.pauseRequested === true,
        revision: body.revision as number,
      };
    },
  };
  for (const [name, path] of Object.entries(applicationRoutes)) {
    api[name] = async (input: unknown = {}, { reconcile = false }: ApiCallOptions = {}) => {
      if (uncertain && name !== 'getWorkspace')
        throw new ApplicationApiError('REFRESH_REQUIRED', 'Сначала обновите данные');
      if (!record(input)) throw new ApplicationApiError('VALIDATION', 'Некорректная команда');
      if (!session || name === 'getWorkspace') adoptSession(await request('/session'));
      const payload: Record<string, unknown> = { ...input };
      delete payload.role;
      delete payload.actorId;
      delete payload.objectIds;
      delete payload.displayName;
      delete payload.roles;
      const mutation = path.startsWith('/commands/');
      try {
        const result = await request(path, { payload, mutation });
        if (name === 'getWorkArchive' && !archiveResponseMatches(result, payload, session!))
          throw contractError();
        if (name === 'getApartmentArchive' && !archiveMatches(result, payload, session!))
          throw contractError();
        if (
          name === 'getApartmentWorkspace' &&
          !workspaceMatches(result, payload as unknown as ApartmentWorkspaceRequest, session!)
        )
          throw contractError();
        if (name === 'getApartmentService' && !serviceViewMatches(result, payload, session!))
          throw contractError();
        // Приглашения жителя для сотрудника: точная форма и область ответа (только два запроса).
        if (!staffInvitationResponseMatches(name, result, payload, session!)) throw contractError();
        if (mutation && !revision(result.revision)) throw unknownOutcome();
        // Команда UC-18 применена (revision есть), но ответ не по контракту — результат неизвестен.
        if (
          mutation &&
          Object.hasOwn(serviceRequestRoutes, name) &&
          !serviceCommandMatches(name, result, payload, session!)
        )
          throw unknownOutcome();
        // Предпросмотр назначения: ревизия, к которой он привязан (её отправляет assign);
        // остальные поля проверяются, только если пришли.
        if (name === 'previewAssignment' && !assignmentPreviewMatches(result, payload, session!))
          throw contractError();
        // Назначение применено (revision есть), но поля не по контракту – результат неизвестен.
        if (name === 'assign' && !assignmentResultMatches(result, payload)) throw unknownOutcome();
        if (name === 'getReturnToWork' && !returnViewMatches(result, payload, session!))
          throw contractError();
        if (
          name === 'returnToWork' &&
          (!text(payload.rowId) ||
            result.rowId !== payload.rowId ||
            result.revision !== (payload.expectedRevision as number) + 1 ||
            !['assembly', 'service'].includes(result.mode as string) ||
            (result.serviceId !== null && !text(result.serviceId)) ||
            (result.mode === 'service') !== (result.serviceId !== null) ||
            Object.keys(result).some(
              (k) => !['rowId', 'revision', 'mode', 'serviceId'].includes(k),
            ))
        )
          throw unknownOutcome();
        if (name === 'getWorkspace') {
          if (
            !revision(result.revision) ||
            (result.account as { id?: unknown } | undefined)?.id !== session!.actorId ||
            result.role !== session!.role ||
            (payload.objectId &&
              result.selectedObjectId &&
              result.selectedObjectId !== payload.objectId)
          )
            throw contractError();
          // Explicit refresh reconciles the server's revision and login before the shell remounts
          // and rereads the active subject. Merely retrying a failed command cannot unlock it.
          if (reconcile) uncertain = false;
        }
        return result;
      } catch (error) {
        if ((error as { outcomeUnknown?: unknown })?.outcomeUnknown) uncertain = true;
        throw error;
      }
    };
  }
  Object.assign(
    api,
    createAssemblyFinishHttpFiles({
      base,
      fetchImpl,
      timeoutMs,
      ApiError: ApplicationApiError,
      onUnauthorized: () => {
        session = null;
      },
      ensureSession: async () => {
        if (uncertain) throw new ApplicationApiError('REFRESH_REQUIRED', 'Сначала обновите данные');
        if (!session) adoptSession(await request('/session'));
        return session!;
      },
    }),
  );
  for (const name of demoOperations) {
    api[name] = async () => {
      throw new ApplicationApiError('DEMO_DISABLED', 'Демооперации недоступны в HTTP-режиме');
    };
  }
  // Все операции applicationRoutes, файловые и демо-заглушки назначены выше.
  return Object.freeze(api) as unknown as CabinetApi;
}
