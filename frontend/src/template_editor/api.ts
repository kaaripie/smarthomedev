/**
 * Клиент API ЛК области «Редактор шаблона». Экраны импортируют только его (и хук).
 * Транспорт call(operationId, { params, query, body }) даёт оболочка (HTTP или демо); при ошибке
 * транспорт бросает объект с полями code/reason/message. Битый ответ отклоняется, права не достраиваются.
 */
import type { Template } from '../types/domain.ts';
import type {
  LayoutRevisionPreview,
  LayoutRevisionResult,
  PublishLayoutRevisionResult,
  ReservedPositionCode,
  TemplateEditorView,
} from '../api/types/template-editor.ts';
import { TEMPLATE_EDITOR_MODES } from './contract.ts';

export class TemplateEditorContractError extends Error {
  declare code: string;
  constructor(message = 'Некорректный ответ API кабинета') {
    super(message);
    this.code = 'CONTRACT';
  }
}

type Loose = Record<string, unknown>;
const record = (v: unknown): v is Loose => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown) => typeof v === 'string';
const bool = (v: unknown) => typeof v === 'boolean';
const count = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;

function checkTemplate(t: Template) {
  return (
    record(t) &&
    text(t.id) &&
    text(t.family) &&
    text(t.name) &&
    Number.isSafeInteger(t.version) &&
    bool(t.published) &&
    Array.isArray(t.rooms) &&
    t.rooms[0]?.id === 'r0' &&
    t.rooms.every((r) => record(r) && text(r.id) && text(r.name)) &&
    Array.isArray(t.positions) &&
    t.positions.every(
      (p) =>
        record(p) && text(p.code) && text(p.type) && text(p.model) && text(p.room) && text(p.name),
    )
  );
}

export function validateTemplateEditorView(input: unknown): TemplateEditorView {
  const body = input as Loose | null | undefined;
  const caps = body?.capabilities as Loose | undefined;
  const ok =
    record(body) &&
    checkTemplate(body.template as Template) &&
    TEMPLATE_EDITOR_MODES.includes(body.mode as string) &&
    record(caps) &&
    ['edit', 'deleteDraft', 'publish', 'versionReport', 'layoutRevision', 'newVersion'].every((k) =>
      bool(caps[k]),
    ) &&
    caps.edit === (body.mode === 'edit') &&
    record(body.attribution) &&
    text(body.attribution.label) &&
    count(body.revision) &&
    count(body.idSeed) &&
    text(body.catalogVersion);
  if (!ok) throw new TemplateEditorContractError();
  return body as unknown as TemplateEditorView;
}

/** Запрос транспорта: параметры пути, query и тело. */
export interface TemplateEditorCallRequest {
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  body?: unknown;
}
export type TemplateEditorCall = (
  operationId: string,
  request: TemplateEditorCallRequest,
) => Promise<unknown>;

/** Адресация шаблона редактора. */
export interface TemplateEditorTarget {
  objectId: string;
  templateId: string;
}

export function createTemplateEditorApi(call: TemplateEditorCall) {
  if (typeof call !== 'function') throw new TypeError('Нужен транспорт API ЛК');
  return Object.freeze({
    async getTemplateEditor({ objectId, templateId }: TemplateEditorTarget) {
      return validateTemplateEditorView(
        await call('getTemplateEditor', { params: { objectId, templateId } }),
      );
    },
    async reservePositionCode({
      objectId,
      templateId,
      typeKey,
    }: TemplateEditorTarget & { typeKey: string }): Promise<ReservedPositionCode> {
      const body = await call('reserveTemplatePositionCode', {
        params: { objectId, templateId },
        body: { typeKey },
      });
      if (!record(body) || !text(body.code) || !text(body.positionId))
        throw new TemplateEditorContractError();
      return body as unknown as ReservedPositionCode;
    },
    async saveDraft({
      objectId,
      templateId,
      template,
      expectedRevision,
    }: TemplateEditorTarget & { template: Template; expectedRevision: number }) {
      return validateTemplateEditorView(
        await call('saveTemplateDraft', {
          params: { objectId, templateId },
          body: { template, expectedRevision },
        }),
      );
    },
    async previewLayoutRevision({
      objectId,
      templateId,
      template,
    }: TemplateEditorTarget & { template: Template }): Promise<LayoutRevisionPreview> {
      const body = await call('previewLayoutRevision', {
        params: { objectId, templateId },
        body: { template },
      });
      if (!record(body) || !Array.isArray(body.summary) || !record(body.counts))
        throw new TemplateEditorContractError();
      return body as unknown as LayoutRevisionPreview;
    },
    async publishLayoutRevision({
      objectId,
      templateId,
      template,
      reason,
      expectedRevision,
    }: TemplateEditorTarget & {
      template: Template;
      reason: string;
      expectedRevision: number;
    }): Promise<PublishLayoutRevisionResult> {
      const body = await call('publishLayoutRevision', {
        params: { objectId, templateId },
        body: { template, reason, expectedRevision },
      });
      // validateTemplateEditorView отклоняет не-объект.
      const raw = body as Loose;
      return {
        ...validateTemplateEditorView(body),
        result: raw.result as LayoutRevisionResult,
        message: raw.message,
      };
    },
  });
}

export const templateEditorKey = (objectId: string, templateId: string) => [
  'templates',
  'editor',
  objectId,
  templateId,
];
