/** HTTP-маршруты команд UC-12 (подключаются в api/http-application.ts applicationRoutes). */
export const changeWorkRoutes = Object.freeze({
  startChangeWork: '/commands/start-change-work',
  confirmChangeReturn: '/commands/confirm-change-return',
  setChangeTask: '/commands/set-change-task',
  finishChangeWork: '/commands/finish-change-work',
  continueVersionWork: '/commands/continue-version-work',
  cancelChangeWork: '/commands/cancel-change-work',
});
export const changeWorkMethodNames = Object.freeze(Object.keys(changeWorkRoutes));
