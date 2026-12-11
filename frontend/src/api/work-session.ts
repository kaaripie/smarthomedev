import type { CabinetState, HeadIdentityRecord, Row, StoreDeps } from '../types/domain.ts';

/** Тело команд сессии мастера (пауза/продолжение, сверка головного). */
export interface WorkSessionRequest {
  role?: string;
  actorId: string;
  rowId?: string;
  action?: string;
  expectedRevision?: number;
  pauseReason?: string;
  code?: string;
  expectedBinding?: unknown;
  confirmed?: unknown;
}
import { objectTechnicians } from './object-technicians.ts';
import { pauseReasons } from '../returns/episode.ts';
import { configuration } from '../template-versions.ts';
import { safePointReason } from './pairing-pause.ts';
import {
  changeContextBlocksAssembly,
  templateBlocksAssembly,
} from '../change_work/assembly-gate.ts';

export function knownWorker(state: CabinetState, row: Row | null | undefined, actorId: string) {
  return objectTechnicians(state, row?.obj as string).some((worker) => worker.id === actorId);
}
import { activeServiceContext } from '../shipments_service/service-context.ts';
import {
  clientServiceAssemblyContext,
  serviceAssemblyContext,
  SERVICE_CONTEXT_TEXT,
} from './service-assembly.ts';

export function activeApartment(state: CabinetState, actorId: string, exceptId?: string | null) {
  const outsideLimit = (row: Row | undefined) => row?.shipped || row?.workCase?.kind === 'service';
  if (outsideLimit(state.rows.find((row) => row.id === exceptId))) return undefined;
  return state.rows.find((item) => {
    if (item.id === exceptId || outsideLimit(item)) return false;
    const ordinary =
      item.worker === actorId &&
      (safePointReason(state, item) ||
        (item.started && !item.paused && !item.sealed && !item.shipped && !item.resident));
    const rework =
      item.workCase?.kind === 'rework' &&
      (item.workCase?.workerId || item.worker) === actorId &&
      item.workCase?.status === 'В работе' &&
      !item.paused;
    return ordinary || rework;
  });
}

export function workSessionReason(
  state: CabinetState,
  row: Row,
  actorId: string,
  action: string | undefined,
) {
  if (!knownWorker(state, row, actorId)) return 'Неизвестный демоаккаунт наладчика';
  if (!row) return 'Квартира не найдена';
  if (row.needsReassignment) return 'Требует переназначения';
  if (row.worker !== actorId) return 'Действие доступно только назначенному наладчику';
  if (
    action !== 'work' &&
    (row.manualReturnActive ||
      (row.returnToWork?.kind === 'manual' && row.returnToWork.status === 'Активен'))
  )
    return 'Управляйте доработкой на вкладке «Доработка»';
  if (!['pause', 'resume', 'work'].includes(action as string)) return 'Неизвестное действие';
  // UC-18: пауза/возобновление после отгрузки – только в активном сервисном контексте.
  if (activeServiceContext(state, row, actorId))
    return serviceSessionReason(state, row, actorId, action);
  if (row.resident || row.shipped || row.sealed) return 'Обычная сборка уже завершена';
  if (changeContextBlocksAssembly(row)) {
    return 'Работы по изменению и сервису выполняются в отдельном контексте';
  }
  if (row.started !== true) return 'Сборка ещё не начата';
  if (row.paused != null && typeof row.paused !== 'boolean') return 'Некорректное состояние паузы';
  if (action !== 'work' && safePointReason(state, row)) return safePointReason(state, row);
  if (action === 'work' && row.checkInProgress) return safePointReason(state, row);
  if (action !== 'resume') return row.paused ? 'Работа уже приостановлена' : '';
  if (!row.paused) return 'Работа не приостановлена';
  if (row.problem) return 'Сначала устраните блокирующую проблему';
  if (!configuration(row, state.templates)) return 'Не назначен опубликованный шаблон';
  if (templateBlocksAssembly(row, state.templates)) {
    return 'Сначала решение инженера по версии шаблона';
  }
  const occupied = activeApartment(state, actorId, row.id);
  return occupied
    ? `Сначала завершите или безопасно приостановите квартиру ${occupied.number}`
    : '';
}

export function serviceSessionReason(
  state: CabinetState,
  row: Row,
  actorId: string,
  action: string | undefined,
) {
  if (action === 'work' && row.checkInProgress) return safePointReason(state, row);
  if (row.paused != null && typeof row.paused !== 'boolean') return 'Некорректное состояние паузы';
  if (action !== 'work' && safePointReason(state, row)) return safePointReason(state, row);
  if (action !== 'resume') return row.paused ? 'Работа уже приостановлена' : '';
  if (!row.paused) return 'Работа не приостановлена';
  return '';
}

const record = (value: unknown): value is Record<string, unknown> =>
  (value && typeof value === 'object' && !Array.isArray(value)) as boolean;
const text = (value: unknown): value is string =>
  typeof value === 'string' && Boolean(value.trim());
const unavailable = (reason: string) => ({ reason, binding: null, token: null, verified: false });

// Причина сессии мастера с учётом сервисной замены (UC-18 × UC-06/07): строка в сервисе —
// только в едином контексте (сервер — serviceAssemblyContext по state.services; клиент —
// { client: true }, capability реестра) и по правилам паузы сервиса; иначе — обычная сборка.
export function assemblySessionReason(
  state: CabinetState,
  row: Row,
  actorId: string,
  { client = false } = {},
) {
  if (row?.workCase?.kind === 'service') {
    const context = client ? clientServiceAssemblyContext : serviceAssemblyContext;
    if (!context(state, row, actorId)) return SERVICE_CONTEXT_TEXT;
    return serviceSessionReason(state, row, actorId, 'work');
  }
  return workSessionReason(state, row, actorId, 'work');
}

export function headIdentityState(
  state: CabinetState,
  row: Row | undefined,
  actorId: string,
  code: string,
  { client = false } = {},
) {
  if (!row || row.worker !== actorId || !knownWorker(state, row, actorId)) {
    return unavailable('Сверка доступна только назначенному наладчику');
  }
  const snapshot = configuration(row, state.templates);
  const positions = Array.isArray(snapshot?.positions) ? snapshot.positions : [];
  const matches = positions.filter((position) => position?.code === code);
  const position = matches[0];
  if (!/^H[1-9]\d*$/.test(code) || matches.length !== 1 || !position?.type?.startsWith('head-')) {
    return unavailable('Выберите уникальную головную позицию из снимка шаблона');
  }
  const binding = row.headBindings?.[code];
  if (
    !record(binding) ||
    binding.status !== 'confirmed' ||
    !text(binding.deviceId) ||
    !text(binding.sn) ||
    !text(binding.model) ||
    row.bound?.[code] !== binding.deviceId
  ) {
    return unavailable('Ожидается подтверждённая привязка с моделью, S/N и Device ID');
  }
  const token =
    row.uiTokens?.heads?.[code] ??
    JSON.stringify([row.tpl, row.version, code, binding.deviceId, binding.sn, binding.model]);
  const verified = row.headIdentityChecks?.[code]?.token === token;
  let reason = assemblySessionReason(state, row, actorId, { client });
  if (!reason && (row.phase || (row.assemblyStart ? 'heads' : null)) !== 'heads') {
    reason = 'Сверка доступна только на этапе головных устройств';
  }
  if (!reason && binding.model !== position.model) reason = 'Модель не соответствует позиции';
  if (!reason && row.problem) reason = 'Сначала устраните блокирующую проблему';
  if (!reason && templateBlocksAssembly(row, state.templates)) {
    reason = 'Сначала решение инженера по версии шаблона';
  }
  if (!reason && activeApartment(state, actorId, row.id)) {
    reason = 'У сотрудника есть другая активная квартира';
  }
  const duplicate = state.rows.some((item) =>
    Object.entries(item.bound || {}).some(
      ([key, id]) => !(item.id === row.id && key === code) && id === binding.deviceId,
    ),
  );
  if (!reason && duplicate) reason = 'Device ID уже назначен другой позиции';
  return { reason, binding, token, verified };
}

export function createWorkSessionMethods({ read, save, ApiError }: StoreDeps) {
  return {
    async changeWorkSession(
      {
        role,
        actorId,
        rowId,
        action,
        expectedRevision,
        pauseReason,
      }: WorkSessionRequest = {} as WorkSessionRequest,
    ) {
      if (!['pause', 'resume'].includes(action as string))
        throw new ApiError('BLOCKED', 'Неизвестное действие');
      if (role !== 'tech' && !(action === 'pause' && ['rp', 'engineer'].includes(role as string))) {
        throw new ApiError('FORBIDDEN', 'Рабочее действие доступно только наладчику');
      }
      const state = read();
      if (expectedRevision !== state.revision) {
        throw new ApiError('CONFLICT', 'Данные изменились. Повторите рабочее действие.');
      }
      // Отсутствующую строку отклоняет workSessionReason («Квартира не найдена»).
      const row = state.rows.find((item) => item.id === rowId) as Row;
      const service = state.services?.find(
        (s) =>
          s.apt === rowId &&
          s.kind === 'request' &&
          s.status === 'Работы начаты' &&
          s.id === row?.workCase?.serviceId,
      );
      if (role !== 'tech' && !service)
        throw new ApiError('FORBIDDEN', 'Нет права приостановить эту квартиру');
      const reason =
        service && role !== 'tech'
          ? serviceSessionReason(state, row, actorId, action)
          : workSessionReason(state, row, actorId, action);
      if (reason) throw new ApiError('BLOCKED', reason);
      if (service && action === 'pause' && !pauseReasons.includes(pauseReason as string))
        throw new ApiError('VALIDATION', 'Выберите причину паузы');
      if (!service && action === 'pause' && !text(pauseReason))
        throw new ApiError('VALIDATION', 'Укажите причину паузы');
      if (row.workSessionHistory !== undefined && !Array.isArray(row.workSessionHistory)) {
        throw new ApiError('CORRUPT', 'Повреждена история рабочих действий');
      }
      if (!Number.isSafeInteger(state.revision + 1)) {
        throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
      }
      state.revision++;
      row.paused = action === 'pause';
      const at = new Date().toISOString();
      if (!service && row.paused) row.pauseStartedAt = at;
      else delete row.pauseStartedAt;
      if (service) {
        if (row.paused)
          service.pauses = [
            ...(service.pauses || []),
            { at: new Date().toISOString(), by: actorId, reason: pauseReason },
          ];
        else if (service.pauses?.at(-1) && !service.pauses.at(-1)!.until)
          service.pauses.at(-1)!.until = new Date().toISOString();
      }
      if (
        !row.paused &&
        row.returnToWork?.kind === 'manual' &&
        row.returnToWork.status === 'Активен'
      )
        row.returnToWork.startedAt ||= new Date().toISOString();
      row.workSessionHistory = [
        ...(row.workSessionHistory || []),
        {
          action,
          actorId,
          revision: state.revision,
          at,
          ...(row.paused ? { reason: (pauseReason as string).trim() } : {}),
          templateId: row.tpl,
          templateVersion: row.version,
        },
      ];
      save(state);
      return { revision: state.revision, rowId, actorId, action };
    },
    async confirmHeadIdentity(
      {
        role,
        actorId,
        rowId,
        code,
        expectedRevision,
        expectedBinding,
        confirmed,
      }: WorkSessionRequest = {} as WorkSessionRequest,
    ) {
      if (role !== 'tech') throw new ApiError('FORBIDDEN', 'Сверка доступна только наладчику');
      const state = read();
      if (state.revision !== expectedRevision) {
        throw new ApiError('CONFLICT', 'Данные изменились. Повторите сверку.');
      }
      const row = state.rows.find((item) => item.id === rowId) as Row;
      const view = headIdentityState(state, row, actorId as string, code as string);
      if (view.reason) throw new ApiError('BLOCKED', view.reason);
      if (expectedBinding !== view.token) {
        throw new ApiError('CONFLICT', 'Экземпляр изменился. Повторите сверку.');
      }
      if (confirmed !== true)
        throw new ApiError('VALIDATION', 'Подтвердите совпадение модели и S/N');
      if (view.verified) throw new ApiError('BLOCKED', 'Этот экземпляр уже сверен');
      if (
        (row.headIdentityChecks !== undefined && !record(row.headIdentityChecks)) ||
        (row.headIdentityHistory !== undefined && !Array.isArray(row.headIdentityHistory))
      ) {
        throw new ApiError('CORRUPT', 'Повреждены результаты сверки');
      }
      if (!Number.isSafeInteger(state.revision + 1)) {
        throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
      }
      state.revision++;
      const binding = view.binding!;
      const result: HeadIdentityRecord = {
        code: code as string,
        token: view.token,
        actorId,
        at: new Date().toISOString(),
        revision: state.revision,
        templateId: row.tpl,
        templateVersion: row.version,
        deviceId: binding.deviceId,
        sn: binding.sn,
        model: binding.model,
      };
      row.headIdentityChecks = { ...(row.headIdentityChecks || {}), [code as string]: result };
      row.headIdentityHistory = [...(row.headIdentityHistory || []), result];
      save(state);
      return { revision: state.revision, rowId, code };
    },
  };
}
