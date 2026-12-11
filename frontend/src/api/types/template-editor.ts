// DTO области «Редактор шаблона»: схемы templateEditorSchemas (template_editor/contract.ts) и
// проверка ответа клиентом (validateTemplateEditorView в template_editor/api.ts).
import type { Template } from '../../types/domain.ts';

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
  /** Вне схемы ReservedPositionCode: эмулятор возвращает ревизию, сеанс редактора её принимает. */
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

/** Ответ publishLayoutRevision: TemplateEditorView и итог выпуска. */
export interface PublishLayoutRevisionResult extends TemplateEditorView {
  result: unknown;
  message: unknown;
}
