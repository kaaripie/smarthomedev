import {
  seed,
  roles,
  templates,
  workers,
  can,
  reason,
  applyBatch,
  stages,
  stage,
  templateOf,
  delivery,
} from '../domain.mjs';
const KEY = 'smarthome-sdds-registry-v1';
const clone = (value) => structuredClone(value);
export class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
export function createDemoApi(storage) {
  const initial = () => ({ schema: 1, revision: 0, rows: clone(seed) });
  function read() {
    let raw;
    try {
      raw = storage.getItem(KEY);
    } catch {
      throw new ApiError('STORAGE', 'Хранилище браузера недоступно');
    }
    if (!raw) return initial();
    try {
      const state = JSON.parse(raw);
      if (
        state.schema !== 1 ||
        !Array.isArray(state.rows) ||
        state.rows.length !== seed.length ||
        new Set(state.rows.map((a) => a.id)).size !== seed.length ||
        !seed.every((a) => state.rows.some((b) => b.id === a.id))
      )
        throw Error();
      if (state.revision === undefined) state.revision = 0;
      if (!Number.isSafeInteger(state.revision) || state.revision < 0) throw Error();
      return state;
    } catch {
      throw new ApiError('CORRUPT', 'Повреждены демоданные. Сбросьте их с подтверждением.');
    }
  }
  function save(state) {
    try {
      storage.setItem(KEY, JSON.stringify(state));
    } catch {
      throw new ApiError('STORAGE', 'Изменения не сохранены: хранилище недоступно');
    }
  }
  function authorize(role, kind) {
    if (!roles[role] || !can(role, kind)) throw new ApiError('FORBIDDEN', 'Нет права на операцию');
  }
  function preview(state, ids, kind) {
    if (!Array.isArray(ids) || !ids.length || ids.some((id) => typeof id !== 'string'))
      throw new ApiError('VALIDATION', 'Выберите квартиры');
    return [...new Set(ids)].map((id) => {
      const a = state.rows.find((row) => row.id === id);
      const message = a ? reason(a, kind) : 'Квартира не найдена';
      return { id, number: a?.number || id, eligible: !message, reason: message };
    });
  }
  return {
    async getRegistry() {
      const state = read();
      const rows = state.rows.map((a) => ({
        ...a,
        templateLabel: templateOf(a)?.name || 'Не назначен',
        kitKey: stage(a),
        kitLabel: stages[stage(a)],
        deliveryLabel: delivery(a),
        workerLabel: workers.find((w) => w.id === a.worker)?.name || 'Не назначен',
      }));
      const capabilities = Object.fromEntries(
        Object.keys(roles).map((role) => [
          role,
          { template: can(role, 'template'), worker: can(role, 'worker') },
        ]),
      );
      return clone({
        revision: state.revision,
        rows,
        templates,
        workers,
        roles,
        stages,
        capabilities,
      });
    },
    async previewAssignment({ role, kind, ids }) {
      authorize(role, kind);
      const state = read();
      return { revision: state.revision, role, kind, items: preview(state, ids, kind) };
    },
    async assign({ role, kind, ids, targetId, expectedRevision }) {
      authorize(role, kind);
      const state = read();
      if (expectedRevision !== state.revision)
        throw new ApiError(
          'CONFLICT',
          'Данные изменились. Обновите список и повторите предпросмотр.',
        );
      const list = kind === 'template' ? templates : workers;
      if (!list.some((item) => item.id === targetId))
        throw new ApiError('VALIDATION', 'Выберите допустимое значение');
      const items = preview(state, ids, kind);
      const result = applyBatch(
        state.rows,
        items.map((item) => item.id),
        kind,
        targetId,
        role,
      );
      if (result.count) save({ schema: 1, revision: state.revision + 1, rows: result.rows });
      return {
        revision: state.revision + (result.count ? 1 : 0),
        changedIds: items.filter((item) => item.eligible).map((item) => item.id),
        skipped: items.filter((item) => !item.eligible),
      };
    },
    async resetDemo() {
      let revision = 0;
      try {
        revision = read().revision;
      } catch (error) {
        if (error.code !== 'CORRUPT') throw error;
      }
      save({ ...initial(), revision: revision + 1 });
    },
  };
}
