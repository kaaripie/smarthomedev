/**
 * Клиент API ЛК области «Редактор шаблона». Экраны импортируют только его (и хук).
 * Транспорт call(operationId, { params, query, body }) даёт оболочка (HTTP или демо); при ошибке
 * транспорт бросает объект с полями code/reason/message. Битый ответ отклоняется, права не достраиваются.
 */
import { TEMPLATE_EDITOR_MODES } from './contract.mjs';

export class TemplateEditorContractError extends Error {
  constructor(message = 'Некорректный ответ API кабинета') {
    super(message);
    this.code = 'CONTRACT';
  }
}

const record = (v) => v && typeof v === 'object' && !Array.isArray(v);
const text = (v) => typeof v === 'string';
const bool = (v) => typeof v === 'boolean';
const count = (v) => Number.isSafeInteger(v) && v >= 0;

function checkTemplate(t) {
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

export function validateTemplateEditorView(body) {
  const caps = body?.capabilities;
  const ok =
    record(body) &&
    checkTemplate(body.template) &&
    TEMPLATE_EDITOR_MODES.includes(body.mode) &&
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
  return body;
}

/** @param {(operationId: string, request: object) => Promise<any>} call */
export function createTemplateEditorApi(call) {
  if (typeof call !== 'function') throw new TypeError('Нужен транспорт API ЛК');
  return Object.freeze({
    async getTemplateEditor({ objectId, templateId }) {
      return validateTemplateEditorView(
        await call('getTemplateEditor', { params: { objectId, templateId } }),
      );
    },
    async reservePositionCode({ objectId, templateId, typeKey }) {
      const body = await call('reserveTemplatePositionCode', {
        params: { objectId, templateId },
        body: { typeKey },
      });
      if (!record(body) || !text(body.code) || !text(body.positionId))
        throw new TemplateEditorContractError();
      return body;
    },
    async saveDraft({ objectId, templateId, template, expectedRevision }) {
      return validateTemplateEditorView(
        await call('saveTemplateDraft', {
          params: { objectId, templateId },
          body: { template, expectedRevision },
        }),
      );
    },
    async previewLayoutRevision({ objectId, templateId, template }) {
      const body = await call('previewLayoutRevision', {
        params: { objectId, templateId },
        body: { template },
      });
      if (!record(body) || !Array.isArray(body.summary) || !record(body.counts))
        throw new TemplateEditorContractError();
      return body;
    },
    async publishLayoutRevision({ objectId, templateId, template, reason, expectedRevision }) {
      const body = await call('publishLayoutRevision', {
        params: { objectId, templateId },
        body: { template, reason, expectedRevision },
      });
      return { ...validateTemplateEditorView(body), result: body.result, message: body.message };
    },
  });
}

export const templateEditorKey = (objectId, templateId) => [
  'templates',
  'editor',
  objectId,
  templateId,
];
