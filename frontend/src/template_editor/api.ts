/**
 * Клиент API ЛК области «Редактор шаблона». Экраны импортируют только его (и хук).
 * Транспорт call(operationId, { params, query, body }) даёт оболочка (HTTP или демо); при ошибке
 * транспорт бросает объект с полями code/reason/message. Битый ответ отклоняется, права не достраиваются.
 */
import type { Template } from '../types/domain.ts';
import type { ReservedPositionCode, TemplateEditorView } from '../api/types/template-editor.ts';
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
/** Р-133: lock – null или { holderId, holderName, since, own }. */
const lockView = (v: unknown) =>
  v === null ||
  (record(v) && text(v.holderId) && text(v.holderName) && text(v.since) && bool(v.own));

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
    ['edit', 'deleteDraft', 'publish', 'versionReport', 'newVersion'].every((k) => bool(caps[k])) &&
    caps.edit === (body.mode === 'edit') &&
    record(body.attribution) &&
    text(body.attribution.label) &&
    lockView(body.lock) &&
    // Своя блокировка – только в режиме правки; чужая – только в просмотре.
    (body.lock === null || (body.lock as Loose).own === (body.mode === 'edit')) &&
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
    /** Р-133: открыть редактор (взять или продлить блокировку черновика). */
    async openTemplateEditor({
      objectId,
      templateId,
      renew = false,
    }: TemplateEditorTarget & { renew?: boolean }) {
      return validateTemplateEditorView(
        await call('openTemplateEditor', {
          params: { objectId, templateId },
          ...(renew ? { body: { renew: true } } : {}),
        }),
      );
    },
    /** Р-133: снять блокировку (выход из редактора; администратор – чужую). */
    async releaseTemplateEditor({ objectId, templateId }: TemplateEditorTarget) {
      return validateTemplateEditorView(
        await call('releaseTemplateEditor', { params: { objectId, templateId } }),
      );
    },
    async saveDraft({
      objectId,
      templateId,
      template,
    }: TemplateEditorTarget & { template: Template }) {
      return validateTemplateEditorView(
        await call('saveTemplateDraft', {
          params: { objectId, templateId },
          body: { template },
        }),
      );
    },
  });
}

export const templateEditorKey = (objectId: string, templateId: string) => [
  'templates',
  'editor',
  objectId,
  templateId,
];
