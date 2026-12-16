import type {
  ApiErrorClass,
  CabinetState,
  Position,
  Row,
  ServiceAccount,
  StoreDeps,
  Template,
} from '../types/domain.ts';

/** Ответ адаптера УД на операцию привязки головного устройства. */
export interface HeadGatewayResult {
  status?: string;
  message?: string;
  [extra: string]: unknown;
}

/** Внутренний адаптер УД первичной привязки (awaitSpeaker, transferHub, return* …). */
export type HeadGatewayOperation =
  | 'awaitSpeaker'
  | 'cancelSpeaker'
  | 'transferHub'
  | 'returnSpeaker'
  | 'returnHub';
export type HeadBindingGateway = Record<
  HeadGatewayOperation,
  (input: Record<string, unknown>) => Promise<HeadGatewayResult | null | undefined>
>;

/** Тело команд первичной привязки головного устройства. */
export interface HeadBindingRequest {
  role?: string;
  actorId: string;
  rowId?: string;
  code: string;
  expectedRevision?: number;
  sn?: unknown;
  model?: unknown;
  deviceId?: string;
  demo?: boolean;
  disposition?: unknown;
}

/** Справочник рабочих аккаунтов окружения (демо) по actorId. */
export type ServiceAccounts = Record<string, ServiceAccount>;
import { trackStepResets } from '../assembly_finish/step-journal.ts';
// UC-06 «Первичная привязка головного устройства (Hn)» — прикладной слой ЛК.
// UI → applicationApi (эти методы) → внутренний адаптер УД (gateway). UI к УД не обращается.
// Правила перенесены из прототипа v8.12 (действует последнее определение функции):
// speakerBindingHTML / speakerAppReady / speakerConfirmSerial / speakerEditSerial /
// emulateSpeakerBinding (колонка), flowHeadPanel / flowHubRegister / flowHubCreateHome /
// flowHeadEmulate / flowHubCards / flowUseHub / freeServiceHubs (хаб), flowHeadWrong /
// flowHeadReturn / flowResetPosition («Заменить устройство»).
// Результат — тот же формат, что читают headIdentityState (сверка), headReady (UC-07) и финиш:
// row.headBindings[Hn] = { status: 'confirmed', deviceId, sn, model, ... }, row.bound[Hn] = deviceId.
import { configuration } from '../template-versions.ts';
import { replaceReason } from '../returns/episode.ts';
import { activeApartment, assemblySessionReason } from './work-session.ts';
import { deviceOperationRunning, DEVICE_OPERATION_WAIT, searchView } from './pairing-pause.ts';
import { templateBlocksAssembly } from '../change_work/assembly-gate.ts';
import { HEAD_DEPENDENTS_TEXT } from './session-blockers.ts';

const record = (value: unknown): value is Record<string, unknown> =>
  (value && typeof value === 'object' && !Array.isArray(value)) as boolean;

export class HeadBindingError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

// Дословные тексты v8.12.
export const HEAD_BINDING_TEXT = Object.freeze({
  search: 'Поиск устройства',
  speakerStep1: 'Привяжите колонку к мобильному приложению Салют по стандартной инструкции.',
  speakerStep2: 'Введите серийный номер колонки.',
  speakerStep2Help:
    'Его можно скопировать из мобильного приложения или считать QR-код на нижней части колонки.',
  speakerStep3Before: 'Произнесите фразу ',
  speakerPhrase: '«Салют, волшебная фраза»',
  speakerStep3After: ' в колонку, серийный номер которой ввели.',
  speakerStep3Locked: 'Станет доступно после подтверждения серийного номера.',
  speakerWaiting: 'Ожидаем появления колонки…',
  speakerAppearing: 'Колонка появляется…',
  speakerSerialLabel: 'Серийный номер колонки',
  speakerEmulate: 'эмулировать успешную привязку',
  serialRequired: 'Введите серийный номер колонки',
  done: 'Готово',
  wrongDevice: 'Заменить устройство',
  account: 'Рабочий аккаунт Салют',
  home: 'Сервисный дом',
  homeMissing: 'Сервисный дом не найден',
  homeAfterRegistration: 'Станет доступен после регистрации аккаунта',
  register: 'Зарегистрировать (демо)',
  createHome: 'Создать дом (демо)',
  hubSteps: [
    'Откройте приложение Салют под рабочим аккаунтом.',
    null, // «Выберите дом «…».» — с именем дома
    'Добавьте Сбер Хаб: «Устройства» → «+» → «Сбер Хаб». Подайте питание и дождитесь индикации.',
    'Выберите обнаруженный хаб кнопкой «Использовать», затем обязательно сверьте S/N с корпусом.',
  ],
  hubsNone: 'Хабы пока не найдены. Добавьте хаб в сервисный дом.',
  hubsNote:
    'При нажатии «Использовать» хаб переносится в B2B и исчезает из сервисного дома. Затем обязательно сверьте S/N с корпусом.',
  use: 'Использовать',
  selected: 'Выбран',
  hubSearching: 'Ищем хаб в сервисном доме…',
  stop: 'Остановить',
  testBadge: 'Тест прототипа',
  hubEmulate: 'Эмулировать привязку',
  hubEmulateBusy: 'Выполняется…',
  hubEmulateNote:
    'В рабочем интерфейсе наладчика этой кнопки не будет: в сервисном доме автоматически появляются добавленные хабы; перенос в B2B выполняется по нажатию «Использовать», затем нужна сверка S/N с корпусом.',
  needAccount: 'Нужен рабочий аккаунт Салют и сервисный дом',
  wrongTitle: 'Заменить устройство',
  wrongHub:
    'Хаб будет отвязан от B2B и возвращён в сервисный дом Салют. После этого можно выбрать другой хаб.',
  wrongSpeaker:
    'Колонка будет возвращена в B2C (отвязана от рабочего контура). Затем подключите нужную колонку, укажите её серийный номер и произнесите фиксированную фразу.',
  wrongConfirm: 'Вернуть и начать заново',
  verifyLockedHub: 'Откроется после выбора хаба',
  verifyLockedSpeaker: 'Откроется после привязки',
  // Записи журнала (flowRecord v8.12).
  logAppReady: 'Подтверждена привязка колонки к мобильному Салют',
  logSerial: 'Подтверждён серийный номер колонки',
  logSpeakerBound: 'Колонка привязана после фиксированной фразы',
  logHubFound: 'Хаб обнаружен в сервисном доме (демо)',
  logHubBound: 'Хаб найден в сервисном доме и переведён в B2B',
  logHubReturned: 'Хаб возвращён из B2B в сервисный дом',
  logSpeakerReturned: 'Колонка возвращена в B2C',
  logAccount: 'Рабочий аккаунт Салют зарегистрирован (демо)',
  logHome: 'Сервисный дом создан (демо)',
  logReset: 'Сброс назначения и зависимых результатов',
});

export const hubHomeStep = (name: string) => `Выберите дом «${name}».`;
export const hubsFound = (count: number) =>
  `Найдено хабов: ${count}. Выберите один и сверьте его S/N с корпусом.`;
export const dependentsReset = (codes: string[]) =>
  `Будут сброшены результаты зависимых устройств: ${codes.join(', ')}.`;
export const accountMissing = (name: string) =>
  `Для наладчика ${name} рабочий аккаунт не зарегистрирован`;
export const serialReopened = (number: unknown, code: string) =>
  `Квартира ${number}: серийный номер колонки ${code} открыт для исправления; ожидание привязки остановлено`;

// Тип головы по позиции снимка: head-hub — хаб; прочие head-* (head-speaker, head-speaker2) — колонки
// (headKind моделей v8.12: speaker/speaker2 → 'speaker', hub → 'hub').
export const kindOf = (position: Position) => {
  if (typeof position?.type !== 'string' || !position.type.startsWith('head-')) return null;
  return position.type === 'head-hub' || position.model === 'hub' ? 'hub' : 'speaker';
};

export function headPositions(row: Row, templates: Template[]) {
  const snapshot = configuration(row, templates);
  const positions = Array.isArray(snapshot?.positions) ? snapshot.positions.filter(Boolean) : [];
  return positions;
}

export function headPosition(state: CabinetState, row: Row, code: string) {
  const all = headPositions(row, state.templates);
  const found = all.filter((p) => p.code === code);
  if (!/^H[1-9]\d*$/.test(code || '') || found.length !== 1 || !kindOf(found[0])) return null;
  return found[0];
}

// accounts — справочник сервисных аккаунтов окружения (в демо — demo/head-binding-demo.ts;
// по HTTP аккаунт отдаёт сервер). Без справочника аккаунт не зарегистрирован (fail closed).
export function serviceAccount(
  state: CabinetState,
  actorId: string,
  accounts: ServiceAccounts = {},
): ServiceAccount {
  const stored = state.headServiceAccounts?.[actorId];
  const source = record(stored)
    ? stored
    : (record(accounts) && accounts[actorId]) || { registered: false, home: null };
  return structuredClone(source);
}

// Хабы сервисного дома, ещё не занятые ни одной позицией (freeServiceHubs v8.12).
function freeHubs(state: CabinetState, account: ServiceAccount) {
  const taken = new Set(state.rows.flatMap((row) => Object.values(row.bound || {})));
  return (account.registered && account.home?.hubs ? account.home.hubs : []).filter(
    (hub) => !taken.has(hub.deviceId),
  );
}

// Общий запрет рабочих действий первичной привязки (speakerEditable/canWork v8.12).
// { reset: true } — «Заменить устройство» Hn (flowHeadWrong → flowHeadReturn → flowResetPosition
// эталона): в сервисной замене доступно на любом этапе (canWork && !sealed), но не во время
// операции на устройстве и не при активном поиске этой квартиры (отмену поиска в УД не
// заявляем — сначала штатная остановка). Только серверное состояние (view — getHeadBinding).
export function headBindingReason(
  state: CabinetState,
  row: Row,
  actorId: string,
  { reset = false } = {},
) {
  if (!row) return 'Квартира не найдена';
  const reason = assemblySessionReason(state, row, actorId);
  if (reason) return reason;
  // Замена доступна на любом этапе работы (сборка, сервис), но не во время операции
  // на устройстве и не при активном поиске этой квартиры.
  if (reset && deviceOperationRunning(row)) return DEVICE_OPERATION_WAIT;
  const search = searchView(state.pairingSearches?.[row.obj]);
  if (reset && search?.active === true && search.rowId === row.id) {
    return 'Сначала остановите поиск устройств';
  }
  if (!reset && (row.phase || (row.assemblyStart ? 'heads' : null)) !== 'heads') {
    return 'Привязка доступна только на этапе головных устройств';
  }
  if (templateBlocksAssembly(row, state.templates)) {
    return 'Сначала решение инженера по версии шаблона';
  }
  if (activeApartment(state, actorId, row.id)) return 'У сотрудника есть другая активная квартира';
  return '';
}

function bindingOf(row: Row, code: string) {
  const binding = row.headBindings?.[code];
  return record(binding) && binding.status === 'confirmed' && row.bound?.[code] === binding.deviceId
    ? binding
    : null;
}

// Проекция для UI: только то, что нужно наладчику, без внутренних идентификаторов УД сверх v8.12.
/** Шаги колонки в проекции привязки. */
export interface SpeakerFlowView {
  appConfirmed: boolean;
  serialConfirmed: string | null;
  serialDraft: string | null;
  waiting: boolean;
}

/** Сервисный дом и свободные хабы в проекции привязки. */
export interface HubFlowView {
  registered: boolean;
  email: string;
  actorName: string;
  home: { name: string } | null;
  hubs: Array<{ deviceId: string; sn: string; model: string; name: string; compatible: boolean }>;
}

export function headBindingView(
  state: CabinetState,
  row: Row | undefined,
  actorId: string,
  code: string,
  { demo = false, accounts = {} }: { demo?: boolean; accounts?: ServiceAccounts } = {},
) {
  const position = row && headPosition(state, row, code);
  if (!row || !position)
    return { reason: 'Выберите уникальную головную позицию из снимка шаблона' };
  const kind = kindOf(position);
  const reason = headBindingReason(state, row, actorId);
  const binding = bindingOf(row, code);
  const stored = row.headBindingFlow?.[code];
  const flow = record(stored) ? stored : {};
  const dependents = headPositions(row, state.templates)
    .filter((p) => p.parent === code && row.bound?.[p.code])
    .map((p) => p.code);
  const view: {
    code: string;
    kind: string | null;
    model: string;
    name: string;
    reason: string;
    demo: boolean;
    binding: { deviceId: string; sn?: string; model?: string; via?: string } | null;
    status: string;
    dependents: string[];
    returnReason: string;
    speaker?: SpeakerFlowView;
    hub?: HubFlowView;
  } = {
    code,
    kind,
    model: position.model,
    name: position.name || '',
    reason,
    demo,
    binding: binding
      ? { deviceId: binding.deviceId, sn: binding.sn, model: binding.model, via: binding.via }
      : null,
    status: binding ? 'bound' : 'unbound',
    dependents,
    // «Заменить устройство» после привязки: v8.12 разрешает, пока квартира в работе и не опечатана.
    // Р-132: пока привязаны подчинённые, головное не заменяется (та же причина в команде).
    returnReason: binding
      ? headBindingReason(state, row, actorId, { reset: true }) ||
        (dependents.length ? HEAD_DEPENDENTS_TEXT : '')
      : 'Устройство не привязано',
  };
  if (kind === 'speaker') {
    view.speaker = {
      appConfirmed: Boolean(flow.appConfirmed),
      serialConfirmed: flow.serialConfirmed?.sn || null,
      // Черновик после «Заменить устройство» на шаге 2 (v8.12 speakerEditSerial сохраняет введённое значение).
      serialDraft: flow.serialConfirmed ? null : flow.serial || null,
      waiting: Boolean(!binding && flow.serialConfirmed),
    };
  } else {
    const account = serviceAccount(state, actorId, accounts);
    const person = state.people?.find((item) => item.id === actorId);
    view.hub = {
      registered: Boolean(account.registered),
      email: account.registered ? account.email || (person?.email as string) || '' : '',
      actorName: person?.name || actorId,
      home: account.registered && account.home ? { name: account.home.name } : null,
      hubs: freeHubs(state, account).map((hub) => ({
        deviceId: hub.deviceId,
        sn: hub.sn,
        model: hub.model,
        name: hub.name || 'Сбер Хаб',
        compatible: hub.model === position.model,
      })),
    };
  }
  return view;
}

// Проверка события «колонка появилась» до записи привязки (общая для демо и сервера):
// обязательные идентификаторы, совпадение S/N с подтверждённым, модель позиции, отсутствие дубля.
export function speakerEventReason(
  state: CabinetState,
  row: Row,
  position: Position,
  event: unknown,
) {
  const flow = row.headBindingFlow?.[position.code];
  const value = (v: unknown): v is string => typeof v === 'string' && Boolean(v.trim());
  if (!record(event) || !value(event.deviceId) || !value(event.sn) || !value(event.model)) {
    return 'Платформа не вернула Device ID, S/N и модель колонки';
  }
  if (event.sn.trim() !== flow?.serialConfirmed?.sn) {
    return 'Серийный номер появившейся колонки не совпадает с введённым';
  }
  if (event.model !== position.model) return 'Модель не соответствует позиции';
  const deviceId = event.deviceId;
  const taken = state.rows.some((item) => Object.values(item.bound || {}).includes(deviceId));
  return taken ? 'Device ID уже назначен другой позиции' : '';
}

export function newDeviceId(state: CabinetState, row: Row, code: string) {
  const taken = new Set(state.rows.flatMap((item) => Object.values(item.bound || {})));
  for (const account of Object.values(state.headServiceAccounts || {}))
    for (const hub of account?.home?.hubs || []) taken.add(hub.deviceId);
  let id: string;
  do {
    state.headBindingCounter = (state.headBindingCounter || 0) + 1;
    id = `DEV-${row.number}-${code}-${state.headBindingCounter}`;
  } while (taken.has(id));
  return id;
}

// Сброс позиции Hn и зависимых (flowResetPosition v8.12). История сохраняется.
export function defaultResetDependent(row: Row, code: string) {
  if (row.deviceBindings) delete row.deviceBindings[code];
}
export function defaultInvalidateFinish(row: Row) {
  delete row.finalChecks;
  delete row.packing;
}

function resetHead(
  state: CabinetState,
  row: Row,
  code: string,
  {
    resetDependent,
    invalidateFinish,
  }: { resetDependent: (row: Row, code: string) => void; invalidateFinish: (row: Row) => void },
) {
  // Р-132: подчинённые к этому моменту отвязаны; сбрасывается только сама головная позиция.
  const affected = [code];
  const checkIds = new Set(
    (configuration(row, state.templates)?.headCheckPlan?.checks || [])
      .filter((check) => affected.includes(check?.code as string))
      .map((check) => check.id),
  );
  const snapshot = affected.map((c) => ({ code: c, id: row.bound?.[c] || null }));
  for (const c of affected) {
    if (row.bound) delete row.bound[c];
    if (row.headBindings) delete row.headBindings[c];
    if (row.headBindingFlow) delete row.headBindingFlow[c];
    if (row.headIdentityChecks) delete row.headIdentityChecks[c];
    if (row.headMarkings) delete row.headMarkings[c];
    if (c !== code) resetDependent(row, c);
  }
  invalidateFinish(row);
  if (row.headCheckResults) {
    for (const id of Object.keys(row.headCheckResults)) {
      if (checkIds.has(id) || affected.includes(row.headCheckResults[id]?.code as string))
        delete row.headCheckResults[id];
    }
  }
  return snapshot;
}

function returnToHeads(state: CabinetState, row: Row, actorId: string, code: string) {
  const entry = {
    from: row.phase || 'service',
    to: 'heads',
    reason: replaceReason(row),
    code,
    actorId,
    at: new Date().toISOString(),
    revision: state.revision,
  };
  row.headStageHistory = [...(row.headStageHistory || []), entry];
  row.deviceStageHistory = [...(row.deviceStageHistory || []), { ...entry }];
  row.phase = 'heads';
}

export function createHeadBindingMethods({
  read,
  save,
  ApiError = HeadBindingError,
  gateway,
  now = () => new Date(),
  // Швы интеграции: UC-08 (resetDeviceResults) и финиш (invalidateFinish).
  resetDependent = defaultResetDependent,
  invalidateFinish = defaultInvalidateFinish,
  accounts = {},
}: Omit<StoreDeps, 'ApiError'> & {
  ApiError?: ApiErrorClass;
  gateway: HeadBindingGateway;
  now?: () => Date;
  resetDependent?: (row: Row, code: string) => void;
  invalidateFinish?: (row: Row) => void;
  accounts?: ServiceAccounts;
}) {
  if (!gateway) throw new Error('UC-06: не задан адаптер УД');
  function begin({ role, rowId, expectedRevision }: HeadBindingRequest) {
    if (role !== 'tech')
      throw new ApiError('FORBIDDEN', 'Рабочее действие доступно только наладчику');
    const state = structuredClone(read());
    if (expectedRevision !== state.revision) {
      throw new ApiError('CONFLICT', 'Данные изменились. Повторите рабочее действие.');
    }
    const row = state.rows.find((item) => item.id === rowId);
    if (!row) throw new ApiError('NOT_FOUND', 'Квартира не найдена');
    return { state, row };
  }
  function workable(
    state: CabinetState,
    row: Row,
    actorId: string,
    code: string,
    kind: string | undefined,
    { reset = false } = {},
  ) {
    const position = headPosition(state, row, code);
    if (!position) {
      throw new ApiError('VALIDATION', 'Выберите уникальную головную позицию из снимка шаблона');
    }
    const reason = headBindingReason(state, row, actorId, { reset });
    if (reason) throw new ApiError('BLOCKED', reason);
    if (kind && kindOf(position) !== kind) {
      throw new ApiError('VALIDATION', 'Действие не соответствует типу головного устройства');
    }
    return position;
  }
  function unbound(row: Row, code: string) {
    // Существующая B2B-привязка не перезаписывается; повтор не создаёт дубль.
    if (row.bound?.[code] || row.headBindings?.[code]) {
      throw new ApiError(
        'BLOCKED',
        'Позиция уже привязана. Для замены используйте «Заменить устройство».',
      );
    }
  }
  function bump(state: CabinetState) {
    if (!Number.isSafeInteger(state.revision + 1))
      throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
    state.revision++;
  }
  function note(state: CabinetState, row: Row, actorId: string, result: string, detail = '') {
    const item = { at: now().toISOString(), actorId, result, detail };
    row.headBindingHistory = [...(row.headBindingHistory || []), item];
    state.registryAudit = [
      {
        at: item.at,
        role: 'tech',
        text: `Квартира ${row.number} · ${result}${detail ? ` · ${detail}` : ''}`,
      },
      ...(state.registryAudit || []),
    ];
  }
  function flowOf(row: Row, code: string) {
    row.headBindingFlow = { ...(row.headBindingFlow || {}) };
    row.headBindingFlow[code] = { ...(row.headBindingFlow[code] || {}) };
    return row.headBindingFlow[code];
  }
  function bind(
    state: CabinetState,
    row: Row,
    actorId: string,
    position: Position,
    { deviceId, sn, model, via }: { deviceId: string; sn: string; model: string; via: string },
  ) {
    const taken = state.rows.some((item) =>
      Object.entries(item.bound || {}).some(
        ([key, id]) => id === deviceId && !(item.id === row.id && key === position.code),
      ),
    );
    if (taken) throw new ApiError('CONFLICT', 'Device ID уже назначен другой позиции');
    if (model !== position.model)
      throw new ApiError('VALIDATION', 'Модель не соответствует позиции');
    row.bound = { ...(row.bound || {}), [position.code]: deviceId };
    row.headBindings = {
      ...(row.headBindings || {}),
      [position.code]: {
        status: 'confirmed',
        deviceId,
        sn,
        model,
        via,
        by: actorId,
        at: now().toISOString(),
      },
    };
  }
  async function call(operation: HeadGatewayOperation, input: Record<string, unknown>) {
    let result: HeadGatewayResult | null | undefined;
    try {
      result = await gateway[operation](input);
    } catch {
      result = null;
    }
    if (result?.status === 'rejected') {
      throw new ApiError('BLOCKED', result.message || 'Платформа отклонила операцию');
    }
    if (result?.status !== 'ok') {
      throw new ApiError(
        'OUTCOME_UNKNOWN',
        'Результат операции неизвестен. Обновите данные перед следующим действием.',
      );
    }
    return result;
  }
  return {
    async getHeadBinding(
      { actorId, rowId, code, demo = false }: HeadBindingRequest = {} as HeadBindingRequest,
    ) {
      const state = read();
      const row = state.rows.find((item) => item.id === rowId);
      if (!row || row.worker !== actorId) {
        return {
          revision: state.revision,
          view: { reason: 'Действие доступно только назначенному наладчику' },
        };
      }
      return {
        revision: state.revision,
        view: headBindingView(state, row, actorId, code, { demo, accounts }),
      };
    },
    // Колонка, шаг 1: «Готово» после привязки к мобильному Салют.
    async confirmSpeakerApp(request: HeadBindingRequest = {} as HeadBindingRequest) {
      const { actorId, code } = request;
      const { state, row } = begin(request);
      workable(state, row, actorId, code, 'speaker');
      unbound(row, code);
      const flow = flowOf(row, code);
      if (flow.appConfirmed) throw new ApiError('BLOCKED', 'Шаг уже подтверждён');
      bump(state);
      flow.appConfirmed = { by: actorId, at: now().toISOString() };
      note(state, row, actorId, HEAD_BINDING_TEXT.logAppReady, code);
      save(state);
      return { revision: state.revision };
    },
    // Колонка, шаг 2: S/N + «Готово». Поле блокируется, ЛК ждёт появления колонки после фразы.
    async confirmSpeakerSerial(request: HeadBindingRequest = {} as HeadBindingRequest) {
      const { actorId, code } = request;
      const sn = typeof request.sn === 'string' ? request.sn.trim() : '';
      const { state, row } = begin(request);
      workable(state, row, actorId, code, 'speaker');
      unbound(row, code);
      const flow = flowOf(row, code);
      if (!flow.appConfirmed)
        throw new ApiError('BLOCKED', 'Сначала подтвердите привязку к мобильному Салют');
      if (flow.serialConfirmed) throw new ApiError('BLOCKED', 'Серийный номер уже подтверждён');
      if (!sn) throw new ApiError('VALIDATION', HEAD_BINDING_TEXT.serialRequired);
      if (sn.length > 64) throw new ApiError('VALIDATION', 'Серийный номер не длиннее 64 символов');
      await call('awaitSpeaker', { rowId: row.id, code, sn, model: request.model });
      bump(state);
      flow.serialConfirmed = { sn, by: actorId, at: now().toISOString() };
      note(state, row, actorId, HEAD_BINDING_TEXT.logSerial, `${code} · ${sn}`);
      save(state);
      return { revision: state.revision };
    },
    // Колонка, шаг 2 «Заменить устройство» до привязки: поле снова доступно, ожидание остановлено.
    async reopenSpeakerSerial(request: HeadBindingRequest = {} as HeadBindingRequest) {
      const { actorId, code } = request;
      const { state, row } = begin(request);
      workable(state, row, actorId, code, 'speaker');
      unbound(row, code);
      const flow = flowOf(row, code);
      if (!flow.appConfirmed || !flow.serialConfirmed)
        throw new ApiError('BLOCKED', 'Серийный номер не подтверждён');
      await call('cancelSpeaker', { rowId: row.id, code, sn: flow.serialConfirmed.sn });
      bump(state);
      flow.serial = flow.serialConfirmed.sn;
      delete flow.serialConfirmed;
      note(state, row, actorId, serialReopened(row.number, code));
      save(state);
      return { revision: state.revision };
    },
    // Хаб: «Использовать» — перенос из сервисного дома в B2B сразу, затем сверка S/N.
    async useServiceHub(request: HeadBindingRequest = {} as HeadBindingRequest) {
      const { actorId, code, deviceId } = request;
      const { state, row } = begin(request);
      const position = workable(state, row, actorId, code, 'hub');
      unbound(row, code);
      const account = serviceAccount(state, actorId, accounts);
      if (!account.registered || !account.home)
        throw new ApiError('BLOCKED', HEAD_BINDING_TEXT.needAccount);
      const hub = freeHubs(state, account).find((item) => item.deviceId === deviceId);
      if (!hub)
        throw new ApiError('CONFLICT', 'Хаб уже недоступен в сервисном доме. Обновите список.');
      if (![hub.deviceId, hub.sn, hub.model].every((v) => typeof v === 'string' && v.trim()))
        throw new ApiError('VALIDATION', 'Платформа не вернула Device ID, S/N и модель хаба');
      if (hub.model !== position.model)
        throw new ApiError('VALIDATION', 'Модель не соответствует позиции');
      await call('transferHub', { rowId: row.id, code, deviceId: hub.deviceId, sn: hub.sn });
      bump(state);
      bind(state, row, actorId, position, {
        deviceId: hub.deviceId,
        sn: hub.sn,
        model: hub.model,
        via: 'service-home',
      });
      // Хаб исчезает из всех сервисных домов (flowUseHub v8.12).
      state.headServiceAccounts = { ...(state.headServiceAccounts || {}) };
      for (const [id, stored] of Object.entries(state.headServiceAccounts)) {
        if (stored?.home?.hubs)
          stored.home.hubs = stored.home.hubs.filter((x) => x.deviceId !== hub.deviceId);
        state.headServiceAccounts[id] = stored;
      }
      account.home!.hubs = account.home!.hubs.filter((x) => x.deviceId !== hub.deviceId);
      state.headServiceAccounts[actorId] = account;
      note(
        state,
        row,
        actorId,
        HEAD_BINDING_TEXT.logHubBound,
        `${code} · ${hub.deviceId} · ${hub.sn}`,
      );
      save(state);
      return { revision: state.revision, deviceId: hub.deviceId };
    },
    // «Заменить устройство» после привязки: колонка → B2C (сброс), хаб → сервисный дом.
    async returnHeadDevice(request: HeadBindingRequest = {} as HeadBindingRequest) {
      const { actorId, code } = request;
      const { state, row } = begin(request);
      if (Object.hasOwn(request, 'disposition'))
        throw new ApiError('VALIDATION', 'Команда замены не принимает вариант возврата');
      const position = workable(state, row, actorId, code, undefined, { reset: true });
      const binding = bindingOf(row, code);
      if (!binding) throw new ApiError('BLOCKED', 'Устройство не привязано');
      // Р-132: головное с привязанными подчинёнными не заменяется; подчинённые не отвязываются сами.
      if (headPositions(row, state.templates).some((p) => p.parent === code && row.bound?.[p.code]))
        throw new ApiError('BLOCKED', HEAD_DEPENDENTS_TEXT);
      const episode = row.workCase?.kind === 'service';
      // Сборка после этапа «Головные»: замена возвращает мастер на «Головные» так же, как сервис.
      const back = episode || Boolean(row.phase && row.phase !== 'heads');
      if (
        back &&
        ((row.headStageHistory !== undefined && !Array.isArray(row.headStageHistory)) ||
          (row.deviceStageHistory !== undefined && !Array.isArray(row.deviceStageHistory)))
      ) {
        throw new ApiError('CORRUPT', 'Повреждена история этапов');
      }
      const kind = kindOf(position);
      await call(kind === 'hub' ? 'returnHub' : 'returnSpeaker', {
        rowId: row.id,
        code,
        deviceId: binding.deviceId,
        sn: binding.sn,
      });
      bump(state);
      const resets = trackStepResets(row);
      const affected = resetHead(state, row, code, { resetDependent, invalidateFinish });
      // Сервис: flowInvalidate(a, 1) — сняты «Головные», «Устройства», «Проверка комплекта»;
      // «Упаковка» и её доказательства сохраняются (invalidateFinish). Переходы дописываются в
      // историю этапов (прежние записи не переписываются), мастер ведёт на «Головные».
      if (back) returnToHeads(state, row, actorId, code);
      resets(
        { actorId, at: new Date().toISOString(), revision: state.revision },
        'замена ' + code,
        'heads',
      );
      note(state, row, actorId, HEAD_BINDING_TEXT.logReset, JSON.stringify(affected));
      if (kind === 'hub') {
        const account = serviceAccount(state, actorId, accounts);
        if (account.registered && account.home) {
          account.home.hubs = [
            ...account.home.hubs.filter((x) => x.deviceId !== binding.deviceId),
            {
              model: binding.model as string,
              name: position.name || 'Сбер Хаб',
              deviceId: binding.deviceId,
              sn: binding.sn as string,
            },
          ];
          state.headServiceAccounts = { ...(state.headServiceAccounts || {}), [actorId]: account };
        }
      }
      note(
        state,
        row,
        actorId,
        kind === 'hub' ? HEAD_BINDING_TEXT.logHubReturned : HEAD_BINDING_TEXT.logSpeakerReturned,
        `${code} · ${binding.deviceId}`,
      );
      save(state);
      return { revision: state.revision };
    },
  };
}

// Демо-операции: явная эмуляция действий УД/мобильного Салют. В HTTP-контракт не входят.
// Эмуляция событий УД/мобильного Салют: только демо-сборка, по HTTP не публикуется.
export const HEAD_BINDING_DEMO_METHODS = Object.freeze([
  'demoSpeakerPhrase',
  'demoRegisterServiceAccount',
  'demoCreateServiceHome',
  'demoAddServiceHub',
] as const);

// HTTP-контракт (Go): только штатные операции; demo* не публикуются.
export const headBindingRoutes = Object.freeze({
  getHeadBinding: '/previews/head-binding',
  confirmSpeakerApp: '/commands/confirm-speaker-app',
  confirmSpeakerSerial: '/commands/confirm-speaker-serial',
  reopenSpeakerSerial: '/commands/reopen-speaker-serial',
  useServiceHub: '/commands/use-service-hub',
  returnHeadDevice: '/commands/return-head-device',
});
