import type { KeyValueStorage } from '../types/domain.ts';
import type { FinishFlow } from './projection.ts';
import type { PhotoBlobs } from './photo-blobs.ts';
// Демо-сервер ЛК для шагов «Проверка комплекта» и «Упаковка». Подключается только из
// demo/application-api.ts: там же проверяются сессия, объект и принадлежность квартиры.
import { createDemoStore } from '../api/demo.ts';
import { createAssemblyFinishMethods, demoScenarioRunner } from './methods.ts';
import { defaultPhotoBlobs } from './photo-blobs.ts';

export function createAssemblyFinishApi(
  storage: KeyValueStorage,
  { photos = defaultPhotoBlobs(), flow }: { photos?: PhotoBlobs; flow?: FinishFlow } = {},
) {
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
