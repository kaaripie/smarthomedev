/** Маршруты applicationApi области «Редактор шаблона» (без демо-кода: импортирует HTTP-клиент). */
export const templateEditorApplicationRoutes = Object.freeze({
  getTemplateEditor: '/queries/template-editor',
  reserveTemplatePositionCode: '/commands/reserve-template-position-code',
  saveTemplateDraft: '/commands/save-template-draft',
  previewLayoutRevision: '/queries/template-layout-revision-preview',
  publishLayoutRevision: '/commands/publish-layout-revision',
});
