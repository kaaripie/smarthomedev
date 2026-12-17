// DTO области «Шаблоны»: ответ listTemplateFamilies (buildTemplateFamilyList в
// templates/read-model.ts) и операции templateOperations (templates/contract.ts).

/** Статус версии в списке шаблонов. */
export type TemplateVersionStatus = 'published' | 'draft';

/** Причина недоступности действия: машинный код и текст подсказки. */
export interface TemplateBlocker {
  reason: string;
  message: string;
}

/** Атрибуция «кто и когда изменил» (attribution в templates/read-model.ts). */
export interface TemplateAttribution {
  person: {
    id: unknown;
    name: string;
    email: unknown;
    active: boolean | null;
  } | null;
  at: unknown;
  label: string;
  dateLabel: string;
}

/** Строка версии семейства. */
export interface TemplateVersionItem {
  id: string;
  familyId: string;
  version: number;
  label: string;
  status: TemplateVersionStatus;
  statusLabel: string;
  attribution: TemplateAttribution;
  appliedCount: number;
  positionsCount: number;
  scenariosCount: number;
  /** open, report, delete (только черновик), export, showApplied. */
  allowedActions: string[];
  blockers: Record<string, TemplateBlocker>;
}

/** Семейство шаблона со списком версий. */
export interface TemplateFamilyItem {
  familyId: string;
  name: string | undefined;
  archived: boolean;
  duplicateSource: { templateId: string; version: number; published: boolean } | null;
  attribution: TemplateAttribution;
  /** newVersion, duplicate, rename, delete, archive | restore. */
  allowedActions: string[];
  blockers: Record<string, TemplateBlocker>;
  versions: TemplateVersionItem[];
}

/** Ответ listTemplateFamilies (TemplateFamilyList + revision). */
export interface TemplateFamilyList {
  object: { id: string; name: string };
  mode: 'manage' | 'view';
  subtitle: string;
  capabilities: { create: boolean; import: boolean; export: boolean };
  query: string;
  families: TemplateFamilyItem[];
  revision?: number;
}
