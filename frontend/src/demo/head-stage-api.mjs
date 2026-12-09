// Demo-only адаптер этапа головных устройств: хранение в браузере и учебная фикстура.
// Правила этапа (headStageState, createHeadStageMethods) остаются в api/head-stage.mjs без
// зависимости от хранилища и демо-сида.
import { HeadStageError, createHeadStageMethods } from '../api/head-stage.mjs';
import { migrateRegistryState } from '../api/registry-state.mjs';
import { storeKitState } from '../api/kit-lifecycle.mjs';
import { freshCabinetState, initialRegistryState } from './initial-state.mjs';

const KEY = 'smarthome-sdds-registry-v1';

export function headStageDemoState(revision) {
  const state = initialRegistryState();
  state.revision = revision;
  const row = state.rows.find((item) => item.id === 'a3');
  row.phase = 'heads';
  row.snapshot.rooms = [{ id: 'r1', name: 'Кухня-гостиная' }];
  row.snapshot.positions = [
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
  row.snapshot.headCheckPlan = {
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

export function createHeadStageApi(storage) {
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
  function save(state, options) {
    try {
      storeKitState(storage, KEY, state, options);
    } catch (error) {
      if (error.code === 'INVALID_KIT_STATUS') throw new HeadStageError('BLOCKED', error.message);
      throw new HeadStageError('STORAGE', 'Изменения не сохранены');
    }
  }
  return {
    ...createHeadStageMethods({ read, save }),
    async loadDemo(expectedRevision) {
      const previous = read();
      if (previous.revision !== expectedRevision)
        throw new HeadStageError('CONFLICT', 'Данные изменились');
      if (!Number.isSafeInteger(previous.revision + 1))
        throw new HeadStageError('VALIDATION', 'Лимит ревизий');
      save(headStageDemoState(previous.revision + 1), { replace: true });
    },
  };
}
