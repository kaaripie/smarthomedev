/** HTTP-маршруты команд UC-12 (подключаются в api/http-application.mjs applicationRoutes). */
export const changeWorkRoutes = Object.freeze({
  previewTemplateReplacement: '/previews/template-replacement',
  assignTemplateReplacement: '/commands/assign-template-replacement',
  startChangeWork: '/commands/start-change-work',
  confirmChangeReturn: '/commands/confirm-change-return',
  finishDisassembly: '/commands/finish-disassembly',
  setChangeTask: '/commands/set-change-task',
  finishChangeWork: '/commands/finish-change-work',
  continueVersionWork: '/commands/continue-version-work',
  cancelChangeWork: '/commands/cancel-change-work',
});
export const changeWorkMethodNames = Object.freeze(Object.keys(changeWorkRoutes));
