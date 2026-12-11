// Единый источник типов API кабинета /api/cabinet/v1 для фронта и сверки с Go-бекендом.
// Константы-списки (роли, коды, этапы) — для проверок и сверки; DTO — из проверок ответов
// клиента и производителей ответов эмулятора (ссылки на модули — в шапке каждого файла).
export * from './session.ts';
export * from './errors.ts';
export * from './cabinet-api.ts';
export * from './registry.ts';
export * from './workspace.ts';
export * from './assembly-workspace.ts';
export * from './staff-invitation.ts';
export * from './statuses.ts';
export * from './template-editor.ts';
export * from './templates.ts';
export type {
  ArchiveRecordEnvelope,
  ArchiveReady,
  ArchiveDocument,
  ArchivePosition,
  ArchiveSeal,
  ArchiveEvent,
} from '../../archive/contract.ts';
export type { ReturnView, ReturnActiveWork } from '../../returns/contract.ts';
export type {
  ApartmentServiceView,
  ServiceCommandResult,
  ServiceRequestDTO,
  ServiceBlockerDTO,
  ServicePerson,
} from '../../shipments_service/service-contract.ts';
export type { FieldShape } from '../registry-row-contract.ts';
export { EXTERNAL_KIT_FILTERS } from '../registry-row-contract.ts';
// Публичная страница жителя (отдельный от кабинета адрес; белый список полей клиента).
export type {
  ResidentPageView,
  ResidentReceiptView,
  ResidentApartment,
  ResidentManager,
} from '../../resident/contract.ts';
