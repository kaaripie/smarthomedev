// Demo-only адаптер этапа головных устройств: хранение в браузере и учебная фикстура.
// Правила этапа (headStageState, createHeadStageMethods) остаются в api/head-stage.ts без
// зависимости от хранилища и демо-сида.
import type { CabinetState, KeyValueStorage, SaveOptions } from '../types/domain.ts';
import { HeadStageError, createHeadStageMethods } from '../api/head-stage.ts';
import { migrateRegistryState } from '../api/registry-state.ts';
import { storeKitState } from '../api/kit-lifecycle.ts';
import { freshCabinetState, initialRegistryState } from './initial-state.ts';

const KEY = 'smarthome-sdds-registry-v1';

export function headStageDemoState(revision: number) {
  const state = initialRegistryState();
  state.revision = revision;
  // Учебная фикстура: квартира a3 с шаблоном есть в initialRegistryState.
  const row = state.rows.find((item) => item.id === 'a3')!;
  const snapshot = row.snapshot!;
  row.phase = 'heads';
  snapshot.rooms = [{ id: 'r1', name: 'Кухня-гостиная' }];
  snapshot.positions = [
    { code: 'H1', type: 'head-speaker', model: 'speaker', name: 'Демоколонка', room: 'r1' },
    {
      code: 'S1',
      type: 'S',
      model: 'SBDV-00200-white',
      name: 'Свет кухни',
      parent: 'H1',
      room: 'r1',
    },
  ];
  snapshot.headCheckPlan = {
    schema: 1,
    scope: 'demo-v1',
    checks: [
      {
        id: 'H1-response',
        code: 'H1',
        title: 'Реакция головного устройства',
        instruction:
          'Учебный сценарий: имитируйте проверку звука выбранной колонки. Опишите наблюдение. Команда реальному устройству не отправляется.',
        expected: 'Реагирует выбранный экземпляр H1; звук слышен.',
      },
    ],
  };
  row.bound = { H1: 'demo-head-201' };
  row.headBindings = {
    H1: { status: 'confirmed', deviceId: 'demo-head-201', sn: 'DEMO-SN-201', model: 'speaker' },
  };
  return state;
}

export function createHeadStageApi(storage: KeyValueStorage) {
  function read() {
    let raw;
    try {
      raw = storage.getItem(KEY);
    } catch {
      throw new HeadStageError('STORAGE', 'Хранилище браузера недоступно');
    }
    try {
      return raw ? migrateRegistryState(JSON.parse(raw)) : freshCabinetState();
    } catch {
      throw new HeadStageError('CORRUPT', 'Повреждены демоданные');
    }
  }
  function save(state: CabinetState, options?: SaveOptions) {
    try {
      storeKitState(storage, KEY, state, options);
    } catch (caught) {
      const error = caught as Error & { code?: string };
      if (error.code === 'INVALID_KIT_STATUS') throw new HeadStageError('BLOCKED', error.message);
      throw new HeadStageError('STORAGE', 'Изменения не сохранены');
    }
  }
  return {
    ...createHeadStageMethods({ read, save }),
    async loadDemo(expectedRevision: number) {
      const previous = read();
      if (previous.revision !== expectedRevision)
        throw new HeadStageError('CONFLICT', 'Данные изменились');
      if (!Number.isSafeInteger(previous.revision + 1))
        throw new HeadStageError('VALIDATION', 'Лимит ревизий');
      save(headStageDemoState(previous.revision + 1), { replace: true });
    },
  };
}
