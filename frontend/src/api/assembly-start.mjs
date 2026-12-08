import { workers } from '../domain.mjs';
import { configuration, projectTemplateState } from '../template-versions.mjs';

export const preparationChecks = [
  { key: 'devices', label: 'Весь состав приборов подготовлен' },
  { key: 'box', label: 'Коробка с вкладышами подготовлена' },
  { key: 'bench', label: 'Рабочий стенд подготовлен' },
  { key: 'network', label: 'Сеть стенда подготовлена' },
  { key: 'printer', label: 'Принтер доступен в локальной сети' },
  { key: 'tape', label: 'Маркировочная лента подготовлена' },
];

const text = (value) => typeof value === 'string' && Boolean(value.trim());
const unavailable = (reason) => ({ items: [], total: null, token: null, reason });

export function assemblyManifest(row, templates) {
  const snapshot = row && configuration(row, templates);
  if (!Array.isArray(snapshot?.positions) || !snapshot.positions.length) {
    return unavailable('В снимке шаблона нет состава устройств. Начало сборки недоступно.');
  }
  const codes = new Set();
  const groups = new Map();
  for (const position of snapshot.positions) {
    if (
      !position ||
      !text(position.code) ||
      !text(position.type) ||
      !text(position.model) ||
      codes.has(position.code) ||
      (position.quantity !== undefined && position.quantity !== 1)
    ) {
      return unavailable(
        'Состав должен содержать уникальные физические позиции с типом и моделью.',
      );
    }
    codes.add(position.code);
    const key = JSON.stringify([position.type, position.model]);
    const item = groups.get(key) || {
      id: key,
      type: position.type,
      model: position.model,
      quantity: 0,
    };
    item.quantity++;
    groups.set(key, item);
  }
  if (!snapshot.positions.some((position) => position.type.startsWith('head-'))) {
    return unavailable('В составе отсутствует головное устройство. Начало сборки недоступно.');
  }
  return {
    items: [...groups.values()],
    total: snapshot.positions.length,
    token: JSON.stringify({
      id: snapshot.id,
      version: snapshot.version,
      positions: snapshot.positions.map(({ code, type, model }) => [code, type, model]),
    }),
    reason: '',
  };
}

export function assemblyStartReason(state, row, actorId) {
  if (!workers.some((worker) => worker.id === actorId)) return 'Неизвестный демоаккаунт наладчика';
  if (!row) return 'Квартира не найдена';
  if (row.worker !== actorId) return 'Начать работу может только назначенный наладчик';
  if (row.resident || row.shipped) return 'Обычная сборка после отгрузки недоступна';
  if (row.sealed) return 'Комплект уже собран';
  if (row.service || row.rework || row.workCase || row.changeWork) {
    return 'Работы по изменению и сервису выполняются в отдельном контексте';
  }
  if (row.pending) return 'Есть незавершённые операции';
  if (row.paused) return 'Для приостановленной квартиры требуется отдельное продолжение работ';
  if (row.started) return 'Работа уже начата';
  if (row.assemblyStart) return 'Контекст начала работ уже существует';
  if (row.problem) return 'Сначала устраните блокирующую проблему';
  if (!configuration(row, state.templates)) return 'Не назначен опубликованный шаблон';
  if (projectTemplateState(row, state.templates).blocksFinalization) {
    return 'Сначала решение инженера по версии шаблона';
  }
  const occupied = state.rows.find((item) => {
    if (item.id === row.id) return false;
    const ordinary =
      item.worker === actorId &&
      (item.pending ||
        (item.started && !item.paused && !item.sealed && !item.shipped && !item.resident));
    const service =
      (item.workCase?.workerId || item.worker) === actorId && item.workCase?.status === 'В работе';
    return ordinary || service;
  });
  if (occupied) return `Сначала завершите или безопасно приостановите квартиру ${occupied.number}`;
  return assemblyManifest(row, state.templates).reason;
}

export function createAssemblyStartMethods({ read, save, ApiError }) {
  return {
    async startAssembly({ role, actorId, rowId, expectedRevision, token, confirmations } = {}) {
      if (role !== 'tech') {
        throw new ApiError('FORBIDDEN', 'Начало обычной сборки доступно только наладчику');
      }
      const state = read();
      if (expectedRevision !== state.revision) {
        throw new ApiError('CONFLICT', 'Данные изменились. Повторите подготовку к сборке.');
      }
      const row = state.rows.find((item) => item.id === rowId);
      const reason = assemblyStartReason(state, row, actorId);
      if (reason) throw new ApiError('BLOCKED', reason);
      const manifest = assemblyManifest(row, state.templates);
      if (token !== manifest.token) {
        throw new ApiError('CONFLICT', 'Состав изменился. Повторите подготовку к сборке.');
      }
      if (
        !confirmations ||
        typeof confirmations !== 'object' ||
        Array.isArray(confirmations) ||
        preparationChecks.some(({ key }) => confirmations[key] !== true)
      ) {
        throw new ApiError('VALIDATION', 'Подтвердите весь состав и готовность рабочего места');
      }
      if (!Number.isSafeInteger(state.revision + 1)) {
        throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
      }
      const snapshot = configuration(row, state.templates);
      state.revision++;
      row.started = true;
      row.paused = false;
      row.assemblyStart = {
        actorId,
        at: new Date().toISOString(),
        revision: state.revision,
        templateId: snapshot.id,
        templateVersion: snapshot.version,
        token: manifest.token,
        items: structuredClone(manifest.items),
        total: manifest.total,
        confirmations: Object.fromEntries(preparationChecks.map(({ key }) => [key, true])),
      };
      save(state);
      return { revision: state.revision, rowId, actorId };
    },
  };
}
