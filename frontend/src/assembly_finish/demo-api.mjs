// Демо-сервер ЛК для шагов «Проверка комплекта» и «Упаковка». Подключается только из
// demo/application-api.mjs: там же проверяются сессия, объект и принадлежность квартиры.
import { createDemoStore } from '../api/demo.mjs';
import { createAssemblyFinishMethods, demoScenarioRunner } from './methods.mjs';
import { defaultPhotoBlobs } from './photo-blobs.mjs';

export function createAssemblyFinishApi(storage, { photos = defaultPhotoBlobs(), flow } = {}) {
  const store = createDemoStore(storage);
  const api = createAssemblyFinishMethods({
    ...store,
    ...(flow ? { flow } : {}),
    photos,
    scenarioRunner: demoScenarioRunner,
  });
  // Старт эмулятора: бинарь, на который не ссылается ни одна квартира (сброс демо, откат
  // этапа другой областью), удаляется.
  api.sweepPhotos().catch(() => {});
  return api;
}
