import { headIdentityState } from './work-session.mjs';
import { reconcileHeadStage } from './head-stage.mjs';

const record = (value) => value && typeof value === 'object' && !Array.isArray(value);

export function headMarkingState(state, row, actorId, code, options = {}) {
  const identity = headIdentityState(state, row, actorId, code, options);
  const saved = row?.headMarkings?.[code];
  const marked = Boolean(identity.token && saved?.token === identity.token);
  const reason = identity.reason || (!identity.verified ? 'Сначала сверьте модель и S/N' : '');
  return { ...identity, reason, marked };
}

export function createHeadMarkingMethods({ read, save, ApiError }) {
  return {
    async confirmHeadMarking({
      role,
      actorId,
      rowId,
      code,
      expectedRevision,
      expectedBinding,
      printed,
      deviceLabel,
      slotLabel,
    } = {}) {
      if (role !== 'tech') throw new ApiError('FORBIDDEN', 'Маркировка доступна только наладчику');
      const state = read();
      if (expectedRevision !== state.revision) {
        throw new ApiError('CONFLICT', 'Данные изменились. Повторите подтверждение маркировки.');
      }
      const row = state.rows.find((item) => item.id === rowId);
      const view = headMarkingState(state, row, actorId, code);
      if (view.reason) throw new ApiError('BLOCKED', view.reason);
      if (view.token !== expectedBinding) {
        throw new ApiError('CONFLICT', 'Экземпляр изменился. Повторите маркировку.');
      }
      if (view.marked)
        throw new ApiError('BLOCKED', 'Маркировка этого экземпляра уже подтверждена');
      if (printed !== true || deviceLabel !== true || slotLabel !== true) {
        throw new ApiError('VALIDATION', 'Подтвердите код на устройстве и слоте коробки');
      }
      if (
        (row.headMarkings !== undefined && !record(row.headMarkings)) ||
        (row.headMarkingHistory !== undefined && !Array.isArray(row.headMarkingHistory))
      ) {
        throw new ApiError('CORRUPT', 'Повреждена история маркировки');
      }
      if (!Number.isSafeInteger(state.revision + 1)) {
        throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
      }
      const result = {
        code,
        token: view.token,
        actorId,
        at: new Date().toISOString(),
        revision: state.revision + 1,
        templateId: row.tpl,
        templateVersion: row.version,
        deviceId: view.binding.deviceId,
        sn: view.binding.sn,
        model: view.binding.model,
        deviceLabel: true,
        printed: true,
        slotLabel: true,
        evidence: 'manual-application-confirmation',
      };
      row.headMarkings = { ...(row.headMarkings || {}), [code]: result };
      row.headMarkingHistory = [...(row.headMarkingHistory || []), result];
      state.revision++;
      reconcileHeadStage(state, row, actorId, ApiError);
      save(state);
      return { revision: state.revision, rowId, code };
    },
  };
}
