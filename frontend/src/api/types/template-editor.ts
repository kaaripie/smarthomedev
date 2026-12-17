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
  newVersion: boolean;
  /** «Назначить квартирам»: последняя опубликованная версия, не архив, право template_assign. */
  assignApartments?: boolean;
  /** Р-133: «Снять блокировку» – администратору при чужой действующей блокировке. */
  releaseLock?: boolean;
}

/** Р-133: действующая блокировка черновика («Редактирует <ФИО>»). */
export interface TemplateEditorLockView {
  holderId: string;
  holderName: string;
  since: string;
  own: boolean;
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
  lock: TemplateEditorLockView | null;
  idSeed: number;
  catalogVersion: string;
}

/** ReservedPositionCode. */
export interface ReservedPositionCode {
  code: string;
  positionId: string;
}
