// Client-side route names, deliberately independent of the emulator and data fixtures.
export const templateApplicationRoutes = Object.freeze({
  listTemplateFamilies: '/queries/template-families',
  createTemplate: '/commands/create-template',
  createTemplateVersion: '/commands/create-template-version',
  duplicateTemplateFamily: '/commands/duplicate-template-family',
  renameTemplateFamily: '/commands/rename-template-family',
  archiveTemplateFamily: '/commands/archive-template-family',
  deleteTemplateFamily: '/commands/delete-template-family',
  deleteTemplateVersion: '/commands/delete-template-version',
  previewTemplatePublish: '/queries/template-publish-preview',
  publishTemplate: '/commands/publish-template',
  getTemplateVersionReport: '/queries/template-version-report',
  getTemplateVersionDecisions: '/queries/template-version-decisions',
  previewTemplateImport: '/queries/template-import-preview',
  commitTemplateImport: '/commands/commit-template-import',
  getTemplateAppliedApartments: '/queries/template-applied-apartments',
  dismissLayoutNote: '/commands/dismiss-layout-note',
});
