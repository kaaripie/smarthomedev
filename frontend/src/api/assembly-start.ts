import type { CabinetState, Position, Row, StoreDeps, Template } from '../types/domain.ts';
import { journalStep } from '../assembly_finish/step-journal.ts';
import { safePointReason } from './pairing-pause.ts';
import { configuration } from '../template-versions.ts';
import { OWNER_REQUIRED, ownerRequiredText, recordOwner } from './assembly-owner.ts';
import { activeApartment, createWorkSessionMethods, knownWorker } from './work-session.ts';
import {
  changeContextBlocksAssembly,
  templateBlocksAssembly,
} from '../change_work/assembly-gate.ts';

export const preparationChecks = [
  { key: 'devices', label: 'Весь состав приборов подготовлен' },
  { key: 'box', label: 'Коробка с вкладышами подготовлена' },
  { key: 'bench', label: 'Рабочий стенд подготовлен' },
  { key: 'network', label: 'Сеть стенда подготовлена' },
  { key: 'printer', label: 'Принтер доступен в локальной сети' },
  { key: 'tape', label: 'Маркировочная лента подготовлена' },
];

const text = (value: unknown): value is string =>
  typeof value === 'string' && Boolean(value.trim());
const unavailable = (reason: string) => ({ items: [], total: null, token: null, reason });
export const emptyCompositionText =
  'В снимке шаблона нет состава устройств. Начало сборки недоступно';

// UC-06: системный минимум v8.12 для Hn (flowPositionReadyBase): привязка, сверка модели и S/N
// с корпусом («Совпадают») и маркировка (печать, «Напечатаны», наклейки на устройство и слот).
// Отдельных наблюдательных проверок Hn в эталоне нет; план формирует сервер при старте сборки
// из типа и модели головных позиций снимка и замораживает его в состоянии работы.
export const HEAD_PLAN_SOURCE = 'v8.12-system-minimum';
export const HEAD_PLAN_REQUIRED = Object.freeze(['binding', 'identity', 'marking']);
export function headSystemPlan(snapshot: { positions?: Position[] } | null | undefined) {
  const heads = (snapshot?.positions || []).filter(
    (position: Position | null) =>
      typeof position?.type === 'string' && position.type.startsWith('head-'),
  );
  return {
    schema: 1,
    source: HEAD_PLAN_SOURCE,
    heads: heads.map(({ code, type, model }) => ({
      code,
      model,
      kind: type === 'head-hub' || model === 'hub' ? 'hub' : 'speaker',
      required: [...HEAD_PLAN_REQUIRED],
    })),
  };
}

export function assemblyManifest(row: Row, templates: Template[]) {
  const snapshot = row && configuration(row, templates);
  if (!Array.isArray(snapshot?.positions) || !snapshot.positions.length) {
    return unavailable(emptyCompositionText);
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
    token:
      row.uiTokens?.manifest ??
      JSON.stringify({
        id: snapshot.id,
        version: snapshot.version,
        positions: snapshot.positions.map(({ code, type, model }) => [code, type, model]),
      }),
    reason: '',
  };
}

export function assemblyStartReason(state: CabinetState, row: Row, actorId: string) {
  if (!knownWorker(state, row, actorId)) return 'Неизвестный демоаккаунт наладчика';
  if (!row) return 'Квартира не найдена';
  if (row.worker !== actorId) return 'Начать работу может только назначенный наладчик';
  if (row.resident || row.shipped) return 'Обычная сборка после отгрузки недоступна';
  if (row.sealed) return 'Комплект уже собран';
  if (changeContextBlocksAssembly(row)) {
    return 'Работы по изменению и сервису выполняются в отдельном контексте';
  }
  if (safePointReason(state, row)) return safePointReason(state, row);
  if (row.paused) return 'Для приостановленной квартиры требуется отдельное продолжение работ';
  if (row.started) return 'Работа уже начата';
  if (row.assemblyStart) return 'Контекст начала работ уже существует';
  if (row.problem) return 'Сначала устраните блокирующую проблему';
  if (!configuration(row, state.templates)) return 'Не назначен опубликованный шаблон';
  if (templateBlocksAssembly(row, state.templates)) {
    return 'Сначала решение инженера по версии шаблона';
  }
  const occupied = activeApartment(state, actorId, row.id);
  if (occupied) return `Сначала завершите или безопасно приостановите квартиру ${occupied.number}`;
  return assemblyManifest(row, state.templates).reason;
}

/** Тело POST /commands/start-assembly + поля доверенной сессии эмулятора. */
export interface StartAssemblyRequest {
  role?: string;
  actorId: string;
  rowId?: unknown;
  expectedRevision?: unknown;
  token?: unknown;
  confirmations?: unknown;
  /** Исполнитель для свободной квартиры (РП/администратор — действующий наладчик объекта). */
  assigneeId?: string;
}

export function createAssemblyStartMethods({ read, save, ApiError }: StoreDeps) {
  return {
    ...createWorkSessionMethods({ read, save, ApiError }),
    async startAssembly(
      {
        role,
        actorId,
        rowId,
        expectedRevision,
        token,
        confirmations,
        assigneeId,
      }: StartAssemblyRequest = {} as StartAssemblyRequest,
    ) {
      const delegated = Boolean(assigneeId && ['admin', 'rp'].includes(role as string));
      if (
        assigneeId !== undefined &&
        !assigneeId &&
        ['tech', 'rp', 'admin'].includes(role as string)
      )
        throw new ApiError(OWNER_REQUIRED, ownerRequiredText);
      if (
        (role !== 'tech' && !delegated) ||
        (role === 'tech' && assigneeId && assigneeId !== actorId)
      ) {
        throw new ApiError('FORBIDDEN', 'Начало обычной сборки доступно только наладчику');
      }
      const state = read();
      if (expectedRevision !== state.revision) {
        throw new ApiError('CONFLICT', 'Данные изменились. Повторите подготовку к сборке.');
      }
      const row = state.rows.find((item) => item.id === rowId);
      if (!row) throw new ApiError('NOT_FOUND', 'Квартира не найдена');
      const worker = (delegated ? assigneeId : actorId) as string;
      if (!row.worker && !assigneeId) throw new ApiError(OWNER_REQUIRED, ownerRequiredText);
      if (!knownWorker(state, row, worker))
        throw new ApiError(OWNER_REQUIRED, 'Нужен действующий наладчик этого объекта');
      const reason = assemblyStartReason(state, row.worker ? row : { ...row, worker }, worker);
      if (reason) throw new ApiError('BLOCKED', reason);
      const manifest = assemblyManifest(row, state.templates);
      if (token !== manifest.token) {
        throw new ApiError('CONFLICT', 'Состав изменился. Повторите подготовку к сборке.');
      }
      if (
        !confirmations ||
        typeof confirmations !== 'object' ||
        Array.isArray(confirmations) ||
        preparationChecks.some(
          ({ key }) => (confirmations as Record<string, unknown>)[key] !== true,
        )
      ) {
        throw new ApiError('VALIDATION', 'Подтвердите весь состав и готовность рабочего места');
      }
      if (!Number.isSafeInteger(state.revision + 1)) {
        throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
      }
      // assemblyStartReason уже проверил назначенный опубликованный шаблон.
      const snapshot = configuration(row, state.templates)!;
      state.revision++;
      if (!row.worker) {
        recordOwner(
          row,
          {
            action: delegated ? 'assign' : 'self-assign',
            actorId,
            workerId: worker,
            at: new Date().toISOString(),
            revision: state.revision,
          },
          ApiError,
        );
        row.worker = worker;
      }
      row.started = true;
      row.paused = false;
      row.assemblyStart = {
        actorId,
        workerId: worker,
        at: new Date().toISOString(),
        revision: state.revision,
        templateId: snapshot.id,
        templateVersion: snapshot.version,
        token: manifest.token,
        items: structuredClone(manifest.items),
        total: manifest.total,
        confirmations: Object.fromEntries(preparationChecks.map(({ key }) => [key, true])),
        headPlan: headSystemPlan(snapshot),
      };
      journalStep(row, 'prep', row.assemblyStart);
      save(state);
      return { revision: state.revision, rowId, actorId };
    },
  };
}
