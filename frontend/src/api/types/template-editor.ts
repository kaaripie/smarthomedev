// DTO области «Редактор шаблона»: схемы templateEditorSchemas (template_editor/contract.ts) и
// проверка ответа клиентом (validateTemplateEditorView в template_editor/api.ts).
import type { Template } from '../../types/domain.ts';
/** Группа устройств шаблона (Template.groups[]), см. templateEditorSchemas.Template.groups. */
export type { DeviceGroup } from '../../types/domain.ts';

export type TemplateEditorMode = 'edit' | 'view';

export interface TemplateEditorCapabilities {
  edit: boolean;
  deleteDraft: boolean;
  publish: boolean;
  versionReport: boolean;
  layoutRevision: boolean;
  newVersion: boolean;
  /** В схеме есть, клиент не проверяет. */
  versionDecisions?: boolean;
  /** «Назначить квартирам»: последняя опубликованная версия, не архив, право template_assign. */
  assignApartments?: boolean;
}

/** Строка «Последнее сохранённое изменение» (attribution в template_editor/access.ts). */
export interface TemplateEditorAttribution {
  person: { id: string | null; name: string; email: string | null } | null;
  at: string | null;
  label: string;
  dateLabel: string;
}

/** Ответ GET редактора шаблона и команд сохранения (TemplateEditorView). */
export interface TemplateEditorView {
  template: Template;
  object?: { id: string; name: string };
  mode: TemplateEditorMode;
  capabilities: TemplateEditorCapabilities;
  attribution: TemplateEditorAttribution;
  revision: number;
  idSeed: number;
  catalogVersion: string;
}

/** ReservedPositionCode. */
export interface ReservedPositionCode {
  code: string;
  positionId: string;
  /**
   * Ревизия после резерва. Необязательна: клиент не проверяет её наличие, сеанс редактора
   * принимает её, только если она ровно на 1 больше загруженной.
   */
  revision?: number;
}

/** LayoutRevisionPreview. */
export interface LayoutRevisionPreview {
  label: string;
  summary: string[];
  counts: { updated?: number; ready?: number; shipped?: number };
  documentWarning: boolean;
  revision: number;
}

/** Итог выпуска редакции размещения: число комплектов и черновиков по категориям. */
export interface LayoutRevisionResult {
  /** Снимок обновлён (не опечатан и не отгружен). */
  updated: number;
  /** Опечатан, не отгружен: правка ждёт. */
  ready: number;
  /** Отгружен: правка ждёт. */
  shipped: number;
  /** Из updated: был сформирован документ квартиры. */
  reset: number;
  /** Черновики новой версии, в которые правка перенесена. */
  drafts: number;
  /** Черновики новой версии, куда правку нужно перенести вручную. */
  behind: number;
}

/** Ответ publishLayoutRevision: TemplateEditorView и итог выпуска. */
export interface PublishLayoutRevisionResult extends TemplateEditorView {
  /** Клиент не проверяет форму: значение передаётся экрану как есть. */
  result: LayoutRevisionResult;
  message: unknown;
}
