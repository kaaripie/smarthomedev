// Контракт API ЛК для шагов «Проверка комплекта» и «Упаковка» (UC-09, UC-10).
// JSON-команды идут общим HTTP-клиентом кабинета; файлы — отдельным multipart/GET (http-files.mjs).
export const assemblyFinishRoutes = Object.freeze({
  setFinalCount: '/commands/set-final-count',
  setFinalCheck: '/commands/set-final-check',
  failFinalCheck: '/commands/fail-final-check',
  retryFinalCheck: '/commands/retry-final-check',
  runFinalScenario: '/commands/run-final-scenario',
  repeatFinalChecks: '/commands/repeat-final-checks',
  attachPackingPhoto: '/commands/attach-packing-photo',
  setPackingCheck: '/commands/set-packing-check',
  buildKitDocument: '/commands/build-kit-document',
  downloadSealPdf: '/commands/download-seal-pdf',
  setReturnNewBox: '/commands/set-return-new-box',
});

/** Файловые операции: POST multipart (stage) и GET бинаря (только привязанные к квартире). */
export const assemblyFinishFileRoutes = Object.freeze({
  stagePackingPhoto: '/uploads/packing-photo',
  getPackingPhoto: '/files/packing-photo',
});

export const assemblyFinishMethodNames = Object.freeze([
  ...Object.keys(assemblyFinishRoutes),
  ...Object.keys(assemblyFinishFileRoutes),
]);
