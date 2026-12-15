// Поверхность API кабинета (/api/cabinet/v1) для фронта: имена операций, маршруты, общие
// формы запросов и ответов. Операции и пути — из applicationRoutes (api/http-application.ts)
// и файловых маршрутов (assembly_finish/routes.ts); type-only импорты не тянут код в бандл.
//
// Транспорт: все операции applicationRoutes — POST JSON с X-CSRF-Token; '/commands/*' —
// запись (успешный ответ обязан содержать revision), остальное — чтение. Отдельно:
// GET /session, GET /registry, GET /device-operations/{rowId}/{operationId}, multipart
// POST /uploads/packing-photo и GET /files/packing-photo.
import type { applicationRoutes, demoOperations, OPERATION_STATUSES } from '../http-application.ts';
import type { assemblyFinishFileRoutes } from '../../assembly_finish/routes.ts';
import type { HEAD_BINDING_DEMO_METHODS } from '../head-binding.ts';
import type { usersObjectRequestFields } from '../../users_object/routes.ts';
import type { residentInvitationRequestFields } from '../../resident/routes.ts';
import type { serviceRequestFields } from '../../shipments_service/service-routes.ts';
import type { shipmentRequestFields } from '../../shipments_service/shipment-routes.ts';
import type { apartmentParamsRequestFields } from '../../registry/apartment-params.ts';
import type { deleteApartmentRequestFields } from '../../registry/apartment-delete.ts';
import type {
  PackingPhotoQuery,
  StagePackingPhotoInput,
} from '../../assembly_finish/http-files.ts';
import type { ArchiveRecordEnvelope } from '../../archive/contract.ts';
import type { Role } from './session.ts';
import type { CabinetWorkspace } from './workspace.ts';
import type { ReturnView } from '../../returns/contract.ts';
import type {
  ApartmentServiceView,
  ServiceCommandResult,
} from '../../shipments_service/service-contract.ts';
import type { ApartmentWorkspace, ApartmentWorkspaceRequest } from './assembly-workspace.ts';
import type { AssignmentPreview, AssignmentResult, RegistrySnapshot } from './registry.ts';
import type { ApartmentInvitationView, InvitationOverview } from './staff-invitation.ts';

/** Имя JSON-операции адаптера (ключ applicationRoutes). */
export type ApplicationOperation = keyof typeof applicationRoutes;
/** Путь операции относительно базы /api/cabinet/v1. */
export type ApplicationRoute = (typeof applicationRoutes)[ApplicationOperation];
/** Файловые операции упаковки. */
export type FileOperation = keyof typeof assemblyFinishFileRoutes;
/** Демооперации: только demo-сборка, в HTTP-режиме — DEMO_DISABLED. */
export type DemoOperation =
  | (typeof demoOperations)[number]
  | (typeof HEAD_BINDING_DEMO_METHODS)[number];

/** Статус долгой операции УД (GET /device-operations/...). */
export type OperationStatus = (typeof OPERATION_STATUSES)[number];

/** Тело запроса по списку полей контракта: все поля необязательны на уровне типа. */
type FieldsRequest<Fields extends readonly string[]> = { [K in Fields[number]]?: unknown };
type FieldMap<M> = {
  -readonly [K in keyof M]: M[K] extends readonly string[] ? FieldsRequest<M[K]> : never;
};

/**
 * Явно описанные в коде тела запросов (списки полей *RequestFields в маршрутах областей).
 * Значения полей проверяет сервер; клиент передаёт их из форм как есть.
 */
export type DeclaredRequests = FieldMap<typeof usersObjectRequestFields> &
  FieldMap<typeof residentInvitationRequestFields> &
  FieldMap<typeof serviceRequestFields> &
  FieldMap<typeof shipmentRequestFields> & {
    updateApartmentParams: FieldsRequest<typeof apartmentParamsRequestFields>;
    deleteApartment: FieldsRequest<typeof deleteApartmentRequestFields>;
    getApartmentWorkspace: ApartmentWorkspaceRequest;
    getApartmentArchive: { objectId?: string; rowId?: string };
    getManualReturn: { objectId?: string; rowId?: string };
  };

/** Произвольное тело JSON-запроса (поля полномочий клиент вырезает). */
export type ApiInput = Record<string, unknown>;

/** Общий минимум успешного ответа записи. */
export interface CommandResult {
  revision: number;
  [field: string]: unknown;
}

/** Ответы, форму которых клиент проверяет строго (fail closed → CONTRACT). */
export interface CheckedResponses {
  getApartmentArchive: ArchiveRecordEnvelope;
  getApartmentWorkspace: ApartmentWorkspace;
  getApartmentService: ApartmentServiceView;
  createServiceRequest: ServiceCommandResult;
  approveServiceRequest: ServiceCommandResult;
  rejectServiceRequest: ServiceCommandResult;
  withdrawServiceRequest: ServiceCommandResult;
  startServiceWork: ServiceCommandResult;
  completeServiceWork: ServiceCommandResult;
  getManualReturn: ReturnView;
  startManualReturn: { rowId: string; revision: number };
  updateManualReturn: { rowId: string; revision: number };
  getInvitationOverview: InvitationOverview;
  getApartmentInvitation: ApartmentInvitationView;
}

/**
 * Ответы, форма которых известна по производителю эмулятора (api/demo.ts), но HTTP-клиент её
 * не проверяет: экран доверяет серверу. Кандидаты на проверку при сверке с Go-бекендом.
 */
export interface UncheckedResponses {
  /** Обязательна revision; role, kind, items проверяются, если пришли. */
  previewAssignment: AssignmentPreview;
  /** Обязательна revision; changedIds (подмножество ids) и skipped – если пришли. */
  assign: AssignmentResult;
  /** Проверяются только revision, account.id, role, selectedObjectId. */
  getWorkspace: CabinetWorkspace;
}

export type RequestOf<K extends string> = K extends keyof DeclaredRequests
  ? DeclaredRequests[K] & ApiInput
  : ApiInput;
export type ResponseOf<K extends string> = K extends keyof CheckedResponses
  ? CheckedResponses[K]
  : K extends keyof UncheckedResponses
    ? UncheckedResponses[K]
    : Record<string, unknown>;

export interface ApiCallOptions {
  /** Явное перечитывание getWorkspace снимает блокировку REFRESH_REQUIRED. */
  reconcile?: boolean;
}

export type ApiMethod<K extends string = string> = (
  input?: RequestOf<K>,
  options?: ApiCallOptions,
) => Promise<ResponseOf<K>>;

/** Ответ GET /device-operations/{rowId}/{operationId}. */
export interface DeviceOperationStatus {
  rowId: string;
  operationId: string;
  status: OperationStatus;
  pauseRequested: boolean;
  revision: number;
}

/** Ответ POST /uploads/packing-photo. */
export interface StagedPackingPhoto {
  uploadId: string;
  [field: string]: unknown;
}

/** Адаптер API кабинета (HTTP или демо): одинаковая поверхность для экранов. */
export type CabinetApi = {
  readonly mode: 'http' | 'demo' | string;
  getRegistry(input?: { objectId?: string }): Promise<RegistrySnapshot>;
  getDeviceOperation(input?: {
    /** Только для эмулятора; HTTP-клиент берёт роль и актора из сессии. */
    role?: Role;
    actorId?: string;
    rowId?: string;
    operationId?: string;
  }): Promise<DeviceOperationStatus>;
  stagePackingPhoto(input?: StagePackingPhotoInput): Promise<StagedPackingPhoto>;
  getPackingPhoto(input?: PackingPhotoQuery): Promise<Blob>;
} & { readonly [K in ApplicationOperation | DemoOperation]: ApiMethod<K> };

export type { PackingPhotoQuery, StagePackingPhotoInput };
