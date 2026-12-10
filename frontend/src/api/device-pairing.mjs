import { trackStepResets } from '../assembly_finish/step-journal.mjs';
// UC-07 «Подключить и назначить одно устройство» — прикладной слой ЛК.
// UI → applicationApi (эти методы) → внутренний адаптер УД (gateway). UI к УД не обращается.
// Правила перенесены из прототипа v8.12: startHeadPairing / stopHeadPairing /
// emulatePeripheral / pairingTick / flowWrongPeripheral / flowAddExtra / flowRemoveExtra.
import { configuration } from '../template-versions.mjs';
import { reworkInProgress } from '../returns/episode.mjs';
import { activeApartment, serviceSessionReason, workSessionReason } from './work-session.mjs';
import {
  clientServiceAssemblyContext,
  SERVICE_CONTEXT_TEXT,
  serviceAssemblyContext,
} from './service-assembly.mjs';
import { deviceModel } from './device-models.mjs';
import {
  DEVICE_OPERATION_WAIT,
  deviceOperationRunning,
  searchView,
  SEARCH_WINDOW,
  stopPairingForPause,
} from './pairing-pause.mjs';
import {
  deviceCheckView,
  deviceStageView,
  positionDone,
  reconcileDeviceStage,
  resetDeviceResults,
} from './device-checks.mjs';
import { templateBlocksAssembly } from '../change_work/assembly-gate.mjs';

export { stopPairingForPause };

const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
const text = (value) => typeof value === 'string' && Boolean(value.trim());

export class DevicePairingError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// Дословные тексты прототипа (pairingPanel, flowRecord, apartmentFlowV81).
export const PAIRING_TEXT = Object.freeze({
  paused: 'Работа приостановлена. Нажмите «Продолжить» в верхнем блоке.',
  serviceWrongDevice:
    'Сервисная замена: устройство будет отключено, его настройки и проверки позиции сброшены. Этап «Устройства» и «Проверку комплекта» нужно пройти заново; упаковка и пломба повторно не требуются.',
  serviceReplace:
    'Сервис: для замены откройте позицию и нажмите «Заменить устройство». После привязки повторите проверки.',
  statusHere: 'Поиск запущен · до нахождения одного устройства',
  statusIdle: 'Поиск не запущен',
  hintActive:
    'Переведите один прибор в режим подключения. После его нахождения поиск на головном устройстве остановится автоматически.',
  hintIdle:
    'Запустите поиск на нужном головном устройстве, затем переведите прибор в режим подключения. Для каждого следующего прибора поиск запускается заново.',
  wrongDevice:
    'Устройство будет отключено от головного устройства. Проверки и маркировка этой позиции будут сброшены. Если поиск на голове запущен, он продолжится.',
  removeExtra:
    'Уберите этот прибор со стенда и убедитесь, что он не входит в состав квартиры. Назначенные позиции при этом не меняются.',
  started: 'Поиск на головном устройстве запущен до нахождения одного прибора',
  previousStopped: 'Предыдущий поиск остановлен',
  stopped: 'Поиск устройств остановлен',
  autoStopped: 'Поиск на головном устройстве автоматически остановлен после нахождения прибора',
  reset: 'Сброс назначения и зависимых результатов',
  extraAdded: 'Обнаружено лишнее демо-устройство',
  extraRemoved: 'Лишний прибор исключён',
  extraName: 'Лишнее устройство со стенда',
});

export const statusElsewhere = (head, number) => `Поиск на другой голове: ${head} · кв. ${number}`;
export const foundText = (head) => `Устройство найдено и подключено к ${head}`;

const isHead = (position) =>
  typeof position?.type === 'string' && position.type.startsWith('head-');

export function devicePositions(row, templates) {
  const snapshot = configuration(row, templates);
  const positions = Array.isArray(snapshot?.positions) ? snapshot.positions.filter(Boolean) : [];
  return positions.filter((p) => !isHead(p) && text(p.code));
}

export function headReady(row, code) {
  const binding = row.headBindings?.[code];
  return (
    record(binding) &&
    binding.status === 'confirmed' &&
    text(binding.deviceId) &&
    row.bound?.[code] === binding.deviceId
  );
}

// Общий запрет рабочих действий этапа «Устройства» (canWork прототипа в терминах репозитория).
// { reset: true } — «Заменить устройство» (flowWrongPeripheral/flowResetPosition эталона): в
// сервисной замене доступно на любом этапе отгруженной квартиры (canWork && serviceWork).
// { client: true } — только проекции UI (по реестру и serviceContexts); команды сервера
// всегда используют строгий serviceAssemblyContext по журналу state.services.
export function devicePairingReason(state, row, actorId, { reset = false, client = false } = {}) {
  if (!row) return 'Квартира не найдена';
  if (row.worker !== actorId) return 'Действие доступно только назначенному наладчику';
  const service = row.workCase?.kind === 'service';
  const context = client ? clientServiceAssemblyContext : serviceAssemblyContext;
  const serviceContext = service ? context(state, row, actorId) : null;
  // Строка в сервисе вне единого контекста (связь с UC-12, расхождение назначения, другая
  // работа) — честный текст отдельного контекста, а не «сборка завершена».
  if (service && !serviceContext) return SERVICE_CONTEXT_TEXT;
  const session = serviceContext
    ? serviceSessionReason(state, row, actorId, 'work')
    : workSessionReason(state, row, actorId, 'work');
  if (session) return row.paused === true && row.started === true ? PAIRING_TEXT.paused : session;
  if (deviceOperationRunning(row)) return DEVICE_OPERATION_WAIT;
  if (row.phase !== 'devices' && !(reset && (serviceContext || reworkInProgress(row)))) {
    return serviceContext
      ? PAIRING_TEXT.serviceReplace
      : 'Подключение устройств доступно на этапе «Устройства»';
  }
  if (row.problem) return 'Сначала устраните блокирующую проблему';
  if (templateBlocksAssembly(row, state.templates)) {
    return 'Сначала решение инженера по версии шаблона';
  }
  if (activeApartment(state, actorId, row.id)) return 'У сотрудника есть другая активная квартира';
  return '';
}

export function pairingSession(state, row) {
  const session = state.pairingSearches?.[row?.obj];
  return record(session) ? searchView(session) : null;
}

// Проекция сессий поиска для GET /registry: без actorId и идентификаторов УД.
export function publicPairingSearches(state) {
  return Object.fromEntries(
    Object.entries(state.pairingSearches || {})
      .filter(([, item]) => record(item))
      .map(([obj, item]) => [
        obj,
        {
          id: item.id,
          obj: item.obj,
          rowId: item.rowId,
          head: item.head,
          targetCode: item.targetCode ?? null,
          active: searchView(item).active === true,
          ...(Number.isFinite(Date.parse(item.startedAt))
            ? { expiresAt: new Date(Date.parse(item.startedAt) + SEARCH_WINDOW).toISOString() }
            : {}),
          stopReason: searchView(item).stopReason ?? null,
        },
      ]),
  );
}

// Проекция UI: состояние — реестр клиента (клиентский контекст сервиса).
export function devicePairingView(state, row, actorId, workspace) {
  const reason = workspace
    ? workspace.stages.devices.blockers.deviceWork || ''
    : devicePairingReason(state, row, actorId, { client: true });
  const session = row ? pairingSession(state, row) : null;
  const active = session?.active === true ? session : null;
  const positions = row
    ? devicePositions(row, state.templates).map((p) => {
        const binding = record(row.deviceBindings?.[p.code]) ? row.deviceBindings[p.code] : null;
        const here = Boolean(active && active.rowId === row.id && active.head === p.parent);
        const other = active && !here ? state.rows.find((item) => item.id === active.rowId) : null;
        return {
          code: p.code,
          name: p.name || '',
          model: p.model,
          parent: p.parent || '',
          room: p.room,
          binding,
          status: positionDone(state, row, p.code)
            ? 'Готово'
            : binding
              ? 'Назначен'
              : 'Не назначен',
          check: deviceCheckView(state, row, actorId, p, {
            rules:
              workspace &&
              (workspace.deviceControls.find((v) => v.code === p.code) || { channels: [] }),
          }),
          parentReady: Boolean(p.parent) && headReady(row, p.parent),
          searchHere: here,
          searchElsewhere: other ? { head: active.head, number: other.number } : null,
        };
      })
    : [];
  return {
    reason,
    resetReason: workspace
      ? ''
      : row
        ? devicePairingReason(state, row, actorId, { reset: true, client: true })
        : reason,
    service: Boolean(row && clientServiceAssemblyContext(state, row, actorId)),
    session: active,
    positions,
    stage: deviceStageView(state, row),
    extras: Array.isArray(row?.pairingExtras) ? row.pairingExtras : [],
    history: Array.isArray(row?.pairingHistory) ? row.pairingHistory : [],
    counters: {
      bound: positions.filter((p) => p.binding).length,
      total: positions.length,
    },
  };
}

// Сервисная замена после подтверждённого комплекта: flowInvalidate(a, 2) эталона — этап
// «Устройства» и следующие за ним проверки снова не пройдены; упаковка сохраняется
// (invalidateFinish при workCase «В работе»). Возврат фиксируется в истории этапа, поэтому
// «Устройства» считаются пройденными только после нового перехода devices → tests.
function returnToDevices(state, row, actorId, code) {
  if (row.deviceStageHistory !== undefined && !Array.isArray(row.deviceStageHistory)) {
    throw new DevicePairingError('CORRUPT', 'Повреждена история этапа устройств');
  }
  row.deviceStageHistory = [
    ...(row.deviceStageHistory || []),
    {
      from: row.phase || 'service',
      to: 'devices',
      reason: reworkInProgress(row) ? 'rework-replace' : 'service-reset',
      code,
      actorId,
      at: new Date().toISOString(),
      revision: state.revision,
    },
  ];
  row.phase = 'devices';
}

export function note(state, row, actorId, text, detail = '') {
  if (row.pairingHistory !== undefined && !Array.isArray(row.pairingHistory)) {
    throw new DevicePairingError('CORRUPT', 'Повреждена история подключения');
  }
  row.pairingHistory = [
    ...(row.pairingHistory || []),
    {
      text,
      detail,
      actorId: actorId || null,
      at: new Date().toISOString(),
      revision: state.revision,
    },
  ];
}

export function bump(state, ApiError) {
  if (!Number.isSafeInteger(state.revision + 1)) {
    throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
  }
  state.revision++;
}

// Обработка события обнаружения от адаптера УД. Не вызывается из UI.
// Возвращает { outcome, code? }; изменяет state, но не сохраняет.
export function ingestPairingEvent(state, event) {
  const session = Object.values(state.pairingSearches || {}).find(
    (item) => record(item) && item.id === event?.sessionId,
  );
  if (!session) return { outcome: 'unknown-session' };
  const row = state.rows.find((item) => item.id === session.rowId);
  if (!row) return { outcome: 'unknown-session' };
  const reject = (outcome, message) => {
    note(state, row, null, message, event.model ? deviceModel(event.model).name : '');
    return { outcome };
  };
  if (!searchView(session).active) {
    Object.assign(session, searchView(session));
    return reject('late', 'Событие после остановки поиска не принято');
  }
  if (
    row.paused === true ||
    row.started !== true ||
    row.worker !== session.actorId ||
    row.phase !== 'devices'
  ) {
    session.active = false;
    session.stoppedAt = new Date().toISOString();
    session.stopReason = row.paused === true ? 'pause' : 'not-in-work';
    return reject('not-in-work', 'Событие поиска отклонено: работа с квартирой не ведётся');
  }
  if (
    row.bound?.[session.head] !== session.headDeviceId ||
    event.headDeviceId !== session.headDeviceId
  ) {
    session.active = false;
    session.stoppedAt = new Date().toISOString();
    session.stopReason = 'head-unavailable';
    return reject('head-unavailable', 'Поиск остановлен: головное устройство изменилось');
  }
  if (!text(event.deviceId) || !text(event.model)) {
    return reject('invalid', 'Событие поиска без модели или ID не принято');
  }
  const duplicate = state.rows.some((item) =>
    Object.values(item.bound || {}).includes(event.deviceId),
  );
  if (duplicate) return reject('duplicate', 'Повторное событие: экземпляр уже назначен');
  const free = devicePositions(row, state.templates).filter(
    (p) => p.parent === session.head && !row.bound?.[p.code],
  );
  const compatible = free.filter((p) => p.model === event.model);
  if (!compatible.length) {
    if ((row.pairingExtras || []).some((item) => item.deviceId === event.deviceId)) {
      return reject('duplicate', 'Повторное событие: прибор уже показан как лишний');
    }
    row.pairingExtras = [
      ...(row.pairingExtras || []),
      {
        deviceId: event.deviceId,
        model: event.model,
        name: deviceModel(event.model).name,
        head: session.head,
        at: new Date().toISOString(),
      },
    ];
    return reject('extra', 'Недопустимая модель не занимает позицию: прибор показан как лишний');
  }
  const target =
    compatible.find((p) => p.code === session.targetCode) ||
    (compatible.length === 1 ? compatible[0] : null);
  if (!target) {
    return reject(
      'ambiguous',
      'Найдено несколько совместимых свободных позиций: выберите позицию и запустите поиск из её карточки',
    );
  }
  row.bound = { ...(row.bound || {}), [target.code]: event.deviceId };
  row.deviceBindings = {
    ...(row.deviceBindings || {}),
    [target.code]: {
      deviceId: event.deviceId,
      model: event.model,
      sn: text(event.sn) ? event.sn : '',
      head: session.head,
      sessionId: session.id,
      actorId: session.actorId,
      at: new Date().toISOString(),
      revision: state.revision,
    },
  };
  session.active = false;
  session.stoppedAt = new Date().toISOString();
  session.stopReason = 'found';
  session.foundCode = target.code;
  note(state, row, session.actorId, foundText(session.head), target.code);
  note(state, row, session.actorId, PAIRING_TEXT.autoStopped, `${session.head} · ${target.code}`);
  return { outcome: 'bound', code: target.code };
}

// Сброс результатов финальных этапов при снятии назначения прибора. После влития assembly_finish
// передаётся invalidateFinish из assembly_finish/projection.mjs; по умолчанию — эквивалентная очистка.
export function defaultInvalidateFinish(row) {
  delete row.finalChecks;
  delete row.packing;
}

export function createDevicePairingMethods({
  read,
  save,
  ApiError = DevicePairingError,
  gateway,
  invalidateFinish = defaultInvalidateFinish,
}) {
  function begin({ role, rowId, expectedRevision }) {
    if (role !== 'tech')
      throw new ApiError('FORBIDDEN', 'Рабочее действие доступно только наладчику');
    const state = read();
    if (expectedRevision !== state.revision) {
      throw new ApiError('CONFLICT', 'Данные изменились. Повторите рабочее действие.');
    }
    const row = state.rows.find((item) => item.id === rowId);
    return { state, row };
  }
  function workable(state, row, actorId, options) {
    const reason = devicePairingReason(state, row, actorId, options);
    if (reason) throw new ApiError('BLOCKED', reason);
  }
  function position(state, row, code) {
    const found = devicePositions(row, state.templates).filter((p) => p.code === code);
    if (found.length !== 1 || !found[0].parent) {
      throw new ApiError('VALIDATION', 'Выберите позицию устройства из состава квартиры');
    }
    return found[0];
  }
  return {
    async startDevicePairing(request = {}) {
      const { actorId, code } = request;
      const { state, row } = begin(request);
      workable(state, row, actorId);
      const p = position(state, row, code);
      if (!headReady(row, p.parent)) throw new ApiError('BLOCKED', `Сначала привяжите ${p.parent}`);
      if (row.bound?.[p.code]) {
        throw new ApiError(
          'BLOCKED',
          'Экземпляр уже назначен. Для замены используйте «Заменить устройство»',
        );
      }
      const previous = pairingSession(state, row);
      if (previous?.active && previous.rowId === row.id && previous.head === p.parent) {
        throw new ApiError('BLOCKED', `Поиск на ${p.parent} уже запущен`);
      }
      let stoppedPrevious = false;
      if (previous?.active) {
        const result = await gateway.cancelSearch({
          sessionId: previous.id,
          headDeviceId: previous.headDeviceId,
        });
        const prevRow = state.rows.find((item) => item.id === previous.rowId);
        if (result?.status !== 'cancelled') {
          throw new ApiError(
            'OUTCOME_UNKNOWN',
            `Остановка поиска на ${previous.head} · кв. ${prevRow?.number ?? '—'} не подтверждена. Новый поиск не запущен.`,
          );
        }
        bump(state, ApiError);
        previous.active = false;
        previous.stoppedAt = new Date().toISOString();
        previous.stopReason = 'switch';
        previous.cancel = 'confirmed';
        const detail = `${previous.head} · квартира ${prevRow?.number ?? previous.rowId}`;
        if (prevRow && prevRow.id !== row.id)
          note(state, prevRow, actorId, PAIRING_TEXT.previousStopped, detail);
        note(state, row, actorId, PAIRING_TEXT.previousStopped, detail);
        stoppedPrevious = true;
      }
      if (!stoppedPrevious) bump(state, ApiError);
      const session = {
        id: `pairing:${row.id}:${p.parent}:${state.revision}`,
        obj: row.obj,
        rowId: row.id,
        head: p.parent,
        headDeviceId: row.bound[p.parent],
        targetCode: p.code,
        actorId,
        active: true,
        startedAt: new Date().toISOString(),
      };
      const started = await gateway.startSearch({
        sessionId: session.id,
        headDeviceId: session.headDeviceId,
        timeoutMs: SEARCH_WINDOW,
      });
      if (started?.status !== 'started') {
        if (stoppedPrevious) save(state);
        throw new ApiError(
          'BLOCKED',
          'Головное устройство не подтвердило запуск поиска. Повторите запуск.',
        );
      }
      state.pairingSearches = { ...(state.pairingSearches || {}), [row.obj]: session };
      note(state, row, actorId, PAIRING_TEXT.started, p.parent);
      save(state);
      // Persist the stop in a live demo tab. Reads and late events use the same deadline
      // even if the browser suspended this timer or the tab was closed.
      const expiresAt = Date.parse(session.startedAt) + SEARCH_WINDOW;
      const expiry = setTimeout(
        () => {
          const current = read();
          const search = current.pairingSearches?.[session.obj];
          if (search?.id !== session.id || !search.active || searchView(search).active) return;
          const kit = current.rows.find((r) => r.id === search.rowId);
          if (!kit) return;
          bump(current, ApiError);
          Object.assign(search, {
            active: false,
            stopReason: 'timeout',
            stoppedAt: new Date(expiresAt).toISOString(),
          });
          note(current, kit, null, PAIRING_TEXT.stopped, 'Истекли три минуты поиска');
          save(current);
        },
        Math.max(0, expiresAt - Date.now()),
      );
      expiry.unref?.();
      return { revision: state.revision, rowId: row.id, sessionId: session.id, head: p.parent };
    },

    async stopDevicePairing(request = {}) {
      const { actorId } = request;
      const { state, row } = begin(request);
      if (!row || row.worker !== actorId) {
        throw new ApiError('BLOCKED', 'Действие доступно только назначенному наладчику');
      }
      const session = pairingSession(state, row);
      if (!session?.active || session.rowId !== row.id) {
        throw new ApiError('BLOCKED', 'В этой квартире нет активного поиска');
      }
      const result = await gateway.cancelSearch({
        sessionId: session.id,
        headDeviceId: session.headDeviceId,
      });
      if (result?.status !== 'cancelled') {
        throw new ApiError(
          'OUTCOME_UNKNOWN',
          'Остановка поиска не подтверждена. Повторите остановку.',
        );
      }
      bump(state, ApiError);
      session.active = false;
      session.stoppedAt = new Date().toISOString();
      session.stopReason = 'manual';
      session.cancel = 'confirmed';
      note(state, row, actorId, PAIRING_TEXT.stopped, session.head);
      save(state);
      return { revision: state.revision, rowId: row.id };
    },

    async rejectPairedDevice(request = {}) {
      const { actorId, code } = request;
      const { state, row } = begin(request);
      if (Object.hasOwn(request, 'disposition'))
        throw new ApiError('VALIDATION', 'Команда замены не принимает вариант возврата');
      workable(state, row, actorId, { reset: true });
      const p = position(state, row, code);
      const binding = row.deviceBindings?.[p.code];
      if (!record(binding) || row.bound?.[p.code] !== binding.deviceId) {
        throw new ApiError('BLOCKED', 'Экземпляр не назначен');
      }
      const result = await gateway.detachDevice({
        deviceId: binding.deviceId,
        headDeviceId: row.bound?.[p.parent],
      });
      if (result?.status !== 'detached') {
        throw new ApiError(
          'OUTCOME_UNKNOWN',
          'Результат отключения неизвестен. Устройство осталось назначенным; повторите действие.',
        );
      }
      bump(state, ApiError);
      const resets = trackStepResets(row);
      const bound = { ...row.bound };
      delete bound[p.code];
      row.bound = bound;
      const bindings = { ...row.deviceBindings };
      delete bindings[p.code];
      row.deviceBindings = bindings;
      resetDeviceResults(row, p.code);
      if (row.phase !== 'devices') returnToDevices(state, row, actorId, p.code);
      invalidateFinish(row);
      resets(
        { actorId, at: new Date().toISOString(), revision: state.revision },
        'замена ' + p.code,
        'devices',
      );
      note(state, row, actorId, PAIRING_TEXT.reset, p.code);
      save(state);
      return { revision: state.revision, rowId: row.id, code: p.code };
    },

    async removeExtraDevice(request = {}) {
      const { actorId, deviceId } = request;
      const { state, row } = begin(request);
      workable(state, row, actorId);
      const extras = Array.isArray(row.pairingExtras) ? row.pairingExtras : [];
      const extra = extras.find((item) => item.deviceId === deviceId);
      if (!extra) throw new ApiError('VALIDATION', 'Лишний прибор не найден');
      bump(state, ApiError);
      row.pairingExtras = extras.filter((item) => item !== extra);
      note(state, row, actorId, PAIRING_TEXT.extraRemoved, extra.name);
      // Последний блокер мог исчезнуть: flowAutoComplete прототипа.
      const advanced = reconcileDeviceStage(state, row, actorId);
      save(state);
      return { revision: state.revision, rowId: row.id, advanced };
    },
  };
}

// Форма адаптера УД этапа «Устройства»: без любой операции — ошибка конфигурации (fail closed),
// иначе TypeError в фоне превратился бы в ложный «неизвестный исход».
const GATEWAY_OPERATIONS = [
  'startSearch',
  'cancelSearch',
  'detachDevice',
  'applySettings',
  'sendCommand',
];
export function assertPairingGateway(gateway) {
  const missing = GATEWAY_OPERATIONS.filter((name) => typeof gateway?.[name] !== 'function');
  if (missing.length)
    throw new DevicePairingError('CONFIG', `Адаптер УД не поддерживает: ${missing.join(', ')}`);
  return gateway;
}

// Стык с assembly_finish: позиция завершена по правилам UC-08 (flowPositionDone прототипа).
export function devicePositionDone(state, row, code) {
  return positionDone(state, row, code);
}

export function pairingExtras(state, row) {
  return Array.isArray(row?.pairingExtras) ? row.pairingExtras : [];
}

// Интерфейс для assembly_finish: чистые функции без DOM.
export const finishFlowAdapter = Object.freeze({
  positionDone: (state, row, code) => devicePositionDone(state, row, code),
  extras: (state, row) => pairingExtras(state, row),
});
