import type {
  ApiErrorClass,
  CabinetState,
  DeviceEvidence,
  DeviceOperation,
  Position,
  Row,
  StoreDeps,
} from '../types/domain.ts';
import type { PairingGateway, PairingRequest } from './device-pairing.ts';
import { journalStep } from '../assembly_finish/step-journal.ts';
import { duringCheck } from './pairing-pause.ts';
// UC-08: настройки, проверка и маркировка конечных приборов этапа «Устройства»
// (flowPositionPanelBase, channelPanel, settingsStepHTML, flowSetCheck, channel*, flowPrint*,
// flowAutoComplete, flowBlockersV64 прототипа v8.12). Сервер ЛК — источник истины: UI только
// вызывает команды applicationApi, адаптер УД (gateway) применяет настройки и отправляет команды.
import { devicePairingReason, devicePositions, note, pairingExtras } from './device-pairing.ts';
import {
  channelDescription,
  channelKey,
  channelLabel,
  deviceModel,
  deviceSettingsList,
  physicalChannels,
  positionChannels,
  settingsHash,
  settingsSummary,
  showsSerial,
} from './device-models.ts';
import { configuration } from '../template-versions.ts';

const record = (value: unknown): value is Record<string, unknown> =>
  (value && typeof value === 'object' && !Array.isArray(value)) as boolean;
const text = (value: unknown): value is string =>
  typeof value === 'string' && Boolean(value.trim());

export const CHECK_TEXT = Object.freeze({
  commandsHint: 'Проверьте реакцию прибора на команды.',
  channelHint: 'Наблюдайте только выбранную клавишу/канал.',
  noEvents: 'Событий ещё не было',
  noChannelEvent: 'Событие ещё не получено',
  verified: 'Проверено',
  channelCommands: 'Реакция на включение и выключение верная',
  channelEvent: 'Источник события и канал совпадают',
  mismatch: 'Не соответствует',
  retry: 'Причина устранена — повторить проверку',
  print: 'Напечатать наклейки',
  printed: 'Напечатаны',
  stickHint: 'Наклейте одинаковый код на прибор и его слот.',
  onDevice: 'Наклеена на устройство',
  onSlot: 'Наклеена на слот',
  sharedLabelsDone: 'Маркировка выполнена для всех каналов. Повторная печать не требуется.',
  applySettings: 'Применить настройки к устройству',
  applying: 'Применяем настройки к устройству…',
  staleSettings: 'Настройки изменились в новой версии шаблона — примените их повторно.',
  bindFirst: 'Сначала привяжите устройство',
  positionFooter: 'Позиция завершится автоматически после всех проверок и маркировки.',
  channelFooter: 'Канал завершится автоматически после проверки и маркировки.',
  channelDone: 'Это логическое устройство проверено',
  stageAuto: 'Этап завершится автоматически',
  stageDone: 'Этап завершён',
  interrupted:
    'Незавершённая операция остановлена. Подтверждённые результаты сохранены; при необходимости запустите операцию снова.',
  printNote: 'Не закрывайте заводские обозначения.',
  printShared:
    'Один физический прибор, два логических устройства. Печатается одна пара наклеек, не по паре на канал.',
});

/** Флаги действий позиции, рассчитанные рабочим пространством (workspace.deviceControls[]). */
export interface DeviceControlRules {
  enabled?: boolean;
  canApply?: boolean;
  canPrint?: boolean;
  canPrinted?: boolean;
  canStick?: boolean;
  canCommand?: boolean;
  canVerify?: boolean;
  channels: Array<{ index?: string; [flag: string]: unknown }>;
}

/** Команда этапа «Устройства» UC-08 (поля тела запроса). */
export interface DeviceCheckRequest extends PairingRequest {
  command?: string;
  channel?: unknown;
  kind?: string;
  value?: unknown;
  observed?: unknown;
  operationId?: string;
}

export const SENSOR_HINTS: Readonly<Record<string, string>> = Object.freeze({
  door: 'Откройте и закройте створку рядом с датчиком',
  leak: 'Намочите контакты датчика',
  motion: 'Имитируйте движение перед датчиком',
  climate: 'Согрейте датчик рукой',
});

const LABEL_KINDS = ['print', 'printok', 'device', 'slot'];
const isCommandable = (p: Position) => ['switch', 'relay'].includes(deviceModel(p.model).behavior);

function checkSet(row: Row, key: string, kind: string) {
  const entry = row.deviceChecks?.[key]?.[kind];
  const code = key.split('~')[0];
  return Boolean(record(entry) && text(row.bound?.[code]) && entry.deviceId === row.bound![code]);
}

function marksOf(row: Row, key: string) {
  const entry = row.deviceChecks?.[key];
  const marks = record(entry) ? entry : {};
  return Object.fromEntries(
    Object.entries(marks)
      .filter(([kind]) => checkSet(row, key, kind))
      .map(([kind, item]) => [kind, { actorId: item.actorId, at: item.at }]),
  );
}

function evidence(
  row: Row,
  key: string,
): { commands: DeviceEvidence['commands']; fresh: DeviceEvidence['fresh'] } {
  const code = key.split('~')[0];
  const item = row.deviceEvidence?.[key];
  if (!record(item) || !text(row.bound?.[code]) || item.deviceId !== row.bound![code]) {
    return { commands: {}, fresh: null };
  }
  return { commands: record(item.commands) ? item.commands : {}, fresh: item.fresh || null };
}

// Долг неизвестного исхода ключуется по стабильному Device ID физического прибора на уровне
// сервера (не по слоту квартиры): замена экземпляра в слоте, возврат старого, перенос прибора
// в другой слот или квартиру, перезагрузка не теряют запись. Одна запись на прибор: повторная
// отправка в УД по нему запрещена, значит второй неизвестный исход по нему возникнуть не может.
export function settingsDebt(state: CabinetState, row: Row, code: string) {
  const id = row?.bound?.[code];
  if (!text(id)) return null;
  const debt = record(state?.deviceSettingsUnknown) ? state.deviceSettingsUnknown![id] : null;
  if (record(debt)) return { deviceId: id, ...debt };
  // Проекция GET /registry (settingsDebts): долги текущих привязок квартиры.
  const projected = state?.settingsDebts?.[row.id]?.[code];
  if (record(projected) && projected.deviceId === id) {
    return { deviceId: id, rowId: row.id, code, operationId: null };
  }
  // Записи коммита bd18d9e (по слоту) читаются fail-closed.
  // Ищем по deviceId во всех слотах квартиры: прибор мог переехать в другой слот.
  const legacy = Object.entries(
    record(row?.deviceSettingsUnknown) ? row.deviceSettingsUnknown! : {},
  ).find(([, item]) => record(item) && item.deviceId === id);
  return legacy ? { code: legacy[0], ...legacy[1], deviceId: id } : null;
}

// Проекция для GET /registry: только статус долга текущей привязки. Без исходной квартиры,
// operationId, actorId и времени: прибор мог прийти из другой квартиры/объекта. deviceId —
// это уже видимая клиенту текущая привязка row.bound[code] (защита от устаревшей проекции).
// Фильтрацию по объекту и роли делает applicationApi (filterDeviceTelemetry).
export function publicSettingsDebts(state: CabinetState) {
  const result: Record<string, Record<string, { status: string; deviceId: string }>> = {};
  for (const row of state.rows || []) {
    for (const code of Object.keys(row.bound || {})) {
      if (!settingsDebt(state, row, code)) continue;
      result[row.id] = {
        ...(result[row.id] || {}),
        [code]: { status: 'unresolved', deviceId: row.bound![code] },
      };
    }
  }
  return result;
}

// Граница DTO реестра (UC-07/UC-08): рабочая телеметрия только по видимым квартирам выбранного
// объекта; внешней стороне (dev/manager — отгруженные квартиры) телеметрия сборки не нужна.
// Служебный словарь долгов в строках (формат bd18d9e) клиенту не отдаётся никогда.
const ROW_WORK_TELEMETRY: Array<keyof Row> = ['deviceOperation', 'deviceSettingsUnknown'];
export function filterDeviceTelemetry(
  dto: { pairingSearches?: unknown; settingsDebts?: unknown },
  rows: Row[],
  { objectId, external }: { objectId: string | null | undefined; external: boolean },
) {
  const visible = new Set(rows.map((row) => row.id));
  const strip: Array<keyof Row> = external ? ROW_WORK_TELEMETRY : ['deviceSettingsUnknown'];
  const pick = (map: unknown, keep: (entry: [string, unknown]) => boolean) =>
    Object.fromEntries(Object.entries(record(map) ? map : {}).filter(keep));
  return {
    rows: rows.map((row) => {
      const next = { ...row };
      for (const key of strip) delete next[key];
      return next;
    }),
    pairingSearches: external
      ? {}
      : pick(dto.pairingSearches, ([obj, item]) => {
          const search = item as { obj?: string; rowId?: string } | null | undefined;
          return (
            obj === objectId && search?.obj === objectId && visible.has(search?.rowId as string)
          );
        }),
    settingsDebts: external ? {} : pick(dto.settingsDebts, ([rowId]) => visible.has(rowId)),
  };
}

export function settingsUnresolved(state: CabinetState, row: Row, code: string) {
  return Boolean(settingsDebt(state, row, code));
}

function settingsState(row: Row, p: Position) {
  const list = deviceSettingsList(p);
  const bound = row.bound?.[p.code];
  const info = row.deviceSettingsApplied?.[p.code];
  const matches = Boolean(record(info) && text(bound) && info.deviceId === bound);
  const done = !list.length || (matches && info!.hash === settingsHash(p));
  return {
    list,
    done,
    stale: Boolean(list.length && matches && info!.hash !== settingsHash(p)),
    info,
  };
}

export function labelsReady(row: Row, p: Position) {
  return LABEL_KINDS.every((kind) => checkSet(row, p.code, kind));
}

export function channelFunctional(row: Row, p: Position, n: number) {
  const key = channelKey(p, n);
  return ['commands', 'event', 'functional'].every((kind) => checkSet(row, key, kind));
}

export function channelDone(row: Row, p: Position, n: number) {
  return (
    channelFunctional(row, p, n) && labelsReady(row, p) && checkSet(row, channelKey(p, n), 'done')
  );
}

export function positionReady(row: Row, p: Position) {
  if (!text(row.bound?.[p.code]) || !settingsState(row, p).done) return false;
  if (physicalChannels(p) > 1) {
    return (
      labelsReady(row, p) && positionChannels(p).every((ch) => channelFunctional(row, p, ch.index))
    );
  }
  return checkSet(row, p.code, 'functional') && labelsReady(row, p);
}

export function positionDone(state: CabinetState, row: Row, code: string) {
  const p = row && devicePositions(row, state.templates).find((item) => item.code === code);
  return Boolean(p && positionReady(row, p) && checkSet(row, p.code, 'done'));
}

export function deviceStageBlockers(state: CabinetState, row: Row) {
  const reasons: string[] = [];
  const positions = devicePositions(row, state.templates);
  const missing = positions.filter((p) => !positionDone(state, row, p.code)).map((p) => p.code);
  if (missing.length) reasons.push(`Завершите позиции: ${missing.join(', ')}`);
  if (pairingExtras(state, row).length) reasons.push('Уберите или разберите лишние устройства');
  const ids = Object.values(row.bound || {}).filter(text);
  if (new Set(ids).size !== ids.length) {
    reasons.push('Один ID назначен нескольким позициям. Исправьте назначение');
  }
  return reasons;
}

function mark(
  state: CabinetState,
  row: Row,
  key: string,
  kind: string,
  actorId: string | undefined,
) {
  const code = key.split('~')[0];
  row.deviceChecks = {
    ...(row.deviceChecks || {}),
    [key]: {
      ...(record(row.deviceChecks?.[key]) ? row.deviceChecks![key] : {}),
      [kind]: {
        deviceId: row.bound![code],
        actorId: actorId || null,
        at: new Date().toISOString(),
        revision: state.revision,
      },
    },
  };
}

function unmark(row: Row, key: string, kinds: string[]) {
  if (!record(row.deviceChecks?.[key])) return;
  const next = { ...row.deviceChecks![key] };
  for (const kind of kinds) delete next[kind];
  row.deviceChecks = { ...row.deviceChecks, [key]: next };
}

function dropKeys<T>(holder: T, code: string): T {
  if (!record(holder)) return holder;
  return Object.fromEntries(
    Object.entries(holder).filter(([key]) => key !== code && !key.startsWith(`${code}~`)),
  ) as T;
}

// flowResetPosition для конечного прибора: сброс настроек, событий, отметок и сбоев позиции.
export function resetDeviceResults(row: Row, code: string) {
  if (row.deviceChecks !== undefined) row.deviceChecks = dropKeys(row.deviceChecks, code);
  if (row.deviceEvidence !== undefined) row.deviceEvidence = dropKeys(row.deviceEvidence, code);
  if (row.deviceFailures !== undefined) row.deviceFailures = dropKeys(row.deviceFailures, code);
  if (record(row.deviceSettingsApplied)) {
    const next = { ...row.deviceSettingsApplied };
    delete next[code];
    row.deviceSettingsApplied = next;
  }
}

// flowAutoComplete: каналы → позиции → этап. Возвращает true, если этап перешёл к «Проверке комплекта».
export function reconcileDeviceStage(state: CabinetState, row: Row, actorId: string) {
  if (row.phase !== 'devices') return false;
  for (const p of devicePositions(row, state.templates)) {
    if (physicalChannels(p) > 1) {
      for (const ch of positionChannels(p)) {
        const key = channelKey(p, ch.index);
        if (
          !checkSet(row, key, 'done') &&
          channelFunctional(row, p, ch.index) &&
          labelsReady(row, p)
        ) {
          mark(state, row, key, 'done', actorId);
          note(
            state,
            row,
            actorId,
            'Логическое устройство завершено автоматически',
            channelDescription(p, ch.index),
          );
        }
      }
    }
    if (!checkSet(row, p.code, 'done') && positionReady(row, p)) {
      mark(state, row, p.code, 'done', actorId);
      note(state, row, actorId, 'Позиция завершена автоматически', p.code);
    }
  }
  if (deviceStageBlockers(state, row).length) return false;
  row.deviceStageHistory = [
    ...(Array.isArray(row.deviceStageHistory) ? row.deviceStageHistory : []),
    {
      from: 'devices',
      to: 'tests',
      actorId,
      at: new Date().toISOString(),
      revision: state.revision,
    },
  ];
  row.phase = 'tests';
  journalStep(row, 'devices', row.deviceStageHistory.at(-1)!);
  note(state, row, actorId, 'Этап завершён автоматически: Устройства');
  return true;
}

function freshView(item: DeviceEvidence['fresh'] | undefined) {
  return item ? { detail: item.detail, at: item.at, channel: item.channel ?? null } : null;
}

export const OPERATION_TEXT: Readonly<Record<string, string>> = Object.freeze({
  running: 'Настройки применяются на устройстве. Дождитесь ответа устройства.',
  pauseRequested:
    'Пауза зарегистрирована. Запрос к устройству уже отправлен и не отменяется; ответ не будет засчитан, после продолжения примените настройки повторно.',
  interrupted:
    'Применение настроек прервано паузой. Ответ устройства не засчитан — примените настройки повторно.',
  unknown:
    'Устройство могло принять настройки. Результат не подтверждён, поэтому повторное применение заблокировано. Кабинет пока не может сверить результат с устройством.',
  unknownRefresh: 'Не опрашивает устройство',
  // Долг привязан к экземпляру: другой проверенный экземпляр того же слота работать может.
  unknownReplace: 'Для продолжения можно выбрать другой экземпляр через «Заменить устройство».',
});

function operationView(state: CabinetState, row: Row, code: string) {
  const op = row?.deviceOperation;
  const own = record(op) && op.code === code && op.kind === 'settings';
  const running = own && op!.status === 'running';
  // Долг неизвестного исхода живёт по позиции, даже если deviceOperation уже другой позиции.
  const debt = running ? null : settingsDebt(state, row, code);
  if (debt) {
    return {
      // Без operationId/исходной квартиры: долг мог возникнуть в другой квартире или объекте.
      operationId: null,
      status: 'unknown',
      pauseRequested: false,
      text: OPERATION_TEXT.unknown,
    };
  }
  if (!own || !op || !['running', 'interrupted'].includes(op.status)) return null;
  return {
    operationId: op.id,
    status: op.status,
    pauseRequested: Boolean(op.pauseRequested),
    text:
      op.status === 'running'
        ? op.pauseRequested
          ? OPERATION_TEXT.pauseRequested
          : OPERATION_TEXT.running
        : OPERATION_TEXT[op.status],
  };
}

export function deviceCheckView(
  state: CabinetState,
  row: Row,
  actorId: string,
  p: Position,
  { client = true, rules }: { client?: boolean; rules?: DeviceControlRules | null | false } = {},
) {
  // Проекция UI по реестру клиента; команды ниже (locate) — строгий серверный предикат.
  const reason = rules ? '' : devicePairingReason(state, row, actorId, { client });
  const bound = text(row.bound?.[p.code]);
  const settings = settingsState(row, p);
  const done = positionDone(state, row, p.code);
  const enabled = rules ? rules.enabled : !reason && !done;
  const behavior = deviceModel(p.model).behavior;
  const labels = Object.fromEntries(LABEL_KINDS.map((k) => [k, checkSet(row, p.code, k)]));
  const base = {
    code: p.code,
    behavior,
    bound,
    done,
    enabled,
    marks: marksOf(row, p.code),
    operation: operationView(state, row, p.code),
    settings: {
      list: settings.list,
      required: settings.list.length > 0,
      done: settings.list.length > 0 && settings.done,
      stale: settings.stale,
      appliedBy: settings.done ? settings.info?.actorId || null : null,
      appliedAt: settings.done ? settings.info?.at || null : null,
      unresolved: settingsUnresolved(state, row, p.code),
      canApply: rules
        ? rules.canApply
        : enabled &&
          bound &&
          settings.list.length > 0 &&
          !settings.done &&
          !settingsUnresolved(state, row, p.code),
    },
    labels: { ...labels, ready: labelsReady(row, p) },
  };
  if (physicalChannels(p) > 1) {
    const channels = positionChannels(p).map((ch) => {
      const key = channelKey(p, ch.index);
      const e = evidence(row, key);
      const failure = record(row.deviceFailures?.[key]) ? row.deviceFailures![key] : null;
      const chDone = channelDone(row, p, ch.index);
      const active = !reason && !chDone && !failure;
      const verify = active && bound && settings.done;
      return {
        index: ch.index,
        key,
        name: ch.name,
        room: ch.room,
        label: channelLabel(p, ch.index),
        description: channelDescription(p, ch.index),
        commands: { on: Boolean(e.commands.on), off: Boolean(e.commands.off) },
        fresh: freshView(e.fresh),
        checks: {
          commands: checkSet(row, key, 'commands'),
          event: checkSet(row, key, 'event'),
        },
        functional: channelFunctional(row, p, ch.index),
        marks: marksOf(row, key),
        done: chDone,
        failure: failure ? { observed: failure.observed, at: failure.at } : null,
        canRetry: Boolean(failure) && !reason,
        canCommand: verify,
        canCheckCommands: verify && Boolean(e.commands.on && e.commands.off),
        canCheckEvent: verify && Boolean(e.fresh),
        canFail: verify,
        ...(rules
          ? Object.fromEntries(
              ['canCommand', 'canCheckCommands', 'canCheckEvent', 'canFail', 'canRetry'].map(
                (k) => [k, rules.channels.find((c) => c.index === String(ch.index))?.[k] === true],
              ),
            )
          : {}),
      };
    });
    const anyFunctional = channels.some((ch) => ch.functional);
    return {
      ...base,
      multi: true,
      channels,
      labels: {
        ...base.labels,
        canPrint: rules ? rules.canPrint : enabled && bound && anyFunctional,
        canPrinted: rules ? rules.canPrinted : enabled && labels.print,
        canStick: rules ? rules.canStick : enabled && labels.printok,
      },
    };
  }
  const e = evidence(row, p.code);
  const functional = checkSet(row, p.code, 'functional');
  return {
    ...base,
    multi: false,
    commandable: isCommandable(p),
    hint: isCommandable(p)
      ? CHECK_TEXT.commandsHint
      : SENSOR_HINTS[behavior] || 'Вызовите событие на устройстве',
    fresh: freshView(e.fresh),
    functional,
    canCommand: rules ? rules.canCommand : enabled && bound && settings.done && isCommandable(p),
    canVerify: rules ? rules.canVerify : enabled && bound && Boolean(e.fresh) && settings.done,
    labels: {
      ...base.labels,
      canPrint: rules ? rules.canPrint : enabled && bound && functional,
      canPrinted: rules ? rules.canPrinted : enabled && labels.print,
      canStick: rules ? rules.canStick : enabled && labels.printok,
    },
  };
}

// Узлы дерева «Структура квартиры» этапа (flowTree прототипа): logicalPositions(t) в порядке
// снимка, многоканальный прибор — узел на каждый канал (ключ code~n), головные — по одному узлу.
/** Узел дерева «Структура квартиры» этапа «Устройства». */
export interface LogicalItem {
  code: string;
  bound: boolean;
  sn: string | null;
  head: boolean;
  key: string;
  channel: number | null;
  name: string;
  room: string | null;
  roomName: string;
  label: string;
  done: boolean;
}

function logicalItems(state: CabinetState, row: Row): LogicalItem[] {
  const snapshot = configuration(row, state.templates);
  const rooms = Array.isArray(snapshot?.rooms) ? snapshot.rooms : [];
  const roomName = (id: string) => rooms.find((r) => r.id === id)?.name || '';
  const positions = Array.isArray(snapshot?.positions) ? snapshot.positions : [];
  const devices = new Map(devicePositions(row, state.templates).map((p) => [p.code, p]));
  return positions.flatMap((raw): LogicalItem[] => {
    const head = typeof raw?.type === 'string' && raw.type.startsWith('head-');
    const p = devices.get(raw?.code) as Position;
    if (!head && !p) return [];
    const code = raw.code;
    const bound = text(row.bound?.[code]);
    const binding = head ? row.headBindings?.[code] : row.deviceBindings?.[code];
    const sn =
      bound &&
      (head || showsSerial(raw.model)) &&
      text(binding?.sn) &&
      binding!.deviceId === row.bound![code]
        ? binding!.sn
        : null;
    const item = { code, bound, sn, head };
    if (head) {
      return [
        {
          ...item,
          key: code,
          channel: null,
          name: raw.name || code,
          room: raw.room || null,
          roomName: roomName(raw.room as string),
          label: '',
          // Этап «Устройства» открывается только после завершения головного этапа.
          done:
            bound &&
            (row.sealed
              ? Boolean(
                  row.headMarkings?.[code]?.token &&
                    row.headMarkings![code].token === row.headIdentityChecks?.[code]?.token,
                )
              : Boolean(row.phase) && row.phase !== 'heads'),
        },
      ];
    }
    if (physicalChannels(p) > 1) {
      return positionChannels(p).map((ch) => ({
        ...item,
        key: channelKey(p, ch.index),
        channel: ch.index,
        name: ch.name,
        room: ch.room || p.room || null,
        roomName: roomName((ch.room || p.room) as string),
        label: channelLabel(p, ch.index),
        done: channelDone(row, p, ch.index),
      }));
    }
    return [
      {
        ...item,
        key: code,
        channel: null,
        name: p.name || code,
        room: p.room || null,
        roomName: roomName(p.room as string),
        label: '',
        done: positionDone(state, row, code),
      },
    ];
  });
}

export function deviceStageView(state: CabinetState, row: Row) {
  const all = row ? configurationPositions(row, state) : [];
  const logical = row ? logicalItems(state, row) : [];
  return {
    blockers: row ? deviceStageBlockers(state, row) : [],
    logical,
    counters: {
      physicalBound: all.filter((p) => text(row!.bound?.[p.code])).length,
      physicalTotal: all.length,
      logicalDone: logical.filter((item) => item.done).length,
      logicalTotal: logical.length,
    },
  };
}

function configurationPositions(row: Row, state: CabinetState) {
  const heads = Object.keys(row.headBindings || {});
  const devices = devicePositions(row, state.templates);
  const codes = new Set([...heads, ...devices.map((p) => p.code)]);
  const snapshotHeads = (row.snapshot?.positions || []).filter(
    (p) => typeof p?.type === 'string' && p.type.startsWith('head-'),
  );
  for (const p of snapshotHeads) codes.add(p.code);
  return [...codes].map((code) => ({ code }));
}

export function demoEventValue(p: Position, seq: number, lastCommand: string | undefined) {
  const behavior = deviceModel(p.model).behavior;
  if (['switch', 'relay'].includes(behavior)) return lastCommand || 'Выключено';
  const odd = seq % 2 === 1;
  if (behavior === 'leak') return odd ? 'Протечка обнаружена' : 'Протечки нет';
  if (behavior === 'door') return odd ? 'Открыто' : 'Закрыто';
  if (behavior === 'motion') return odd ? 'Движение обнаружено' : 'Движения нет';
  if (behavior === 'climate') return odd ? 'Температура 23,4 °C' : 'Температура 23,6 °C';
  return 'Новое событие';
}

// Событие устройства от адаптера УД. Принимается только для привязанного экземпляра квартиры
// на этапе «Устройства» в работе; иначе отбрасывается без записи.
export function ingestDeviceEvent(state: CabinetState, event: unknown) {
  if (!record(event) || !text(event.deviceId)) return { outcome: 'invalid' };
  for (const row of state.rows) {
    const p = devicePositions(row, state.templates).find(
      (item) => row.bound?.[item.code] === event.deviceId,
    );
    if (!p) continue;
    if (row.phase !== 'devices' || row.started !== true || row.paused === true) {
      return { outcome: 'not-in-work' };
    }
    const multi = physicalChannels(p) > 1;
    const channel = multi ? Number(event.channel) : null;
    if (multi && !positionChannels(p).some((ch) => ch.index === channel)) {
      return { outcome: 'invalid' };
    }
    const key = multi ? channelKey(p, channel as number) : p.code;
    const previous = row.deviceEvidence?.[key];
    const own = record(previous) && previous.deviceId === event.deviceId ? previous : null;
    const seq = (own?.seq || 0) + 1;
    const value = text(event.value) ? event.value : demoEventValue(p, seq, own?.state);
    row.deviceEvidence = {
      ...(row.deviceEvidence || {}),
      [key]: {
        deviceId: event.deviceId,
        commands: own?.commands || {},
        state: own?.state,
        seq,
        fresh: {
          at: new Date().toISOString(),
          detail: value,
          channel,
          deviceId: event.deviceId,
          source: 'device',
        },
      },
    };
    return { outcome: 'accepted', rowId: row.id, code: p.code, key };
  }
  return { outcome: 'unknown-device' };
}

export function createDeviceCheckMethods({
  read,
  save,
  ApiError,
  gateway,
  operationTimeout = 30000,
  // Только demo/test-композиция: регистрирует фоновые ответы адаптера (settle для тестов).
  trackBackground = null,
}: StoreDeps & {
  ApiError: ApiErrorClass;
  gateway: PairingGateway;
  operationTimeout?: number;
  trackBackground?: ((id: string, settle: Promise<void>) => void) | null;
}) {
  if (!gateway) throw new Error('UC-08: не задан адаптер УД');
  function publicOperation(op: DeviceOperation) {
    return {
      operationId: op.id,
      kind: op.kind,
      code: op.code,
      status: op.status,
      pauseRequested: Boolean(op.pauseRequested),
      startedAt: op.startedAt,
      finishedAt: op.finishedAt || null,
    };
  }
  function terminate(state: CabinetState, row: Row, status: string, text: string, detail: string) {
    bump(state);
    const op = row.deviceOperation as DeviceOperation;
    row.deviceOperation = { ...op, status, finishedAt: new Date().toISOString() };
    // Неизвестный исход — долг по физическому прибору (см. settingsDebt); deviceOperation
    // другой позиции его не стирает. Повторная отправка в УД по прибору запрещена до сверки.
    if (status === 'unknown') {
      state.deviceSettingsUnknown = {
        ...(record(state.deviceSettingsUnknown) ? state.deviceSettingsUnknown : {}),
        [op.deviceId]: {
          rowId: row.id,
          code: op.code,
          operationId: op.id,
          kind: op.kind,
          actorId: op.actorId,
          at: row.deviceOperation!.finishedAt,
          revision: state.revision,
        },
      };
    }
    note(state, row, op.actorId, text, detail);
  }
  // Сервер сам переводит зависшую операцию в unknown по истечении срока ответа адаптера.
  function sweep(state: CabinetState, row: Row | undefined) {
    const op = row?.deviceOperation;
    if (!record(op) || op.status !== 'running') return false;
    if (!(Date.now() > Date.parse(op.deadlineAt))) return false;
    terminate(
      state,
      row!,
      'unknown',
      'Результат применения настроек неизвестен',
      `${op.code} · нет ответа устройства; повторное применение заблокировано`,
    );
    return true;
  }
  function completeOperation(id: string, outcome: string) {
    const state = read();
    const row = state.rows.find((item) => item.deviceOperation?.id === id);
    const op = row?.deviceOperation;
    if (!row || !op || op.status !== 'running') return;
    const p = devicePositions(row, state.templates).find((item) => item.code === op.code);
    if (outcome !== 'applied') {
      // Неподтверждённый ответ остаётся неизвестным и после паузы: устройство могло принять настройки.
      terminate(
        state,
        row,
        'unknown',
        'Результат применения настроек неизвестен',
        `${op.code} · устройство могло принять настройки; повторное применение заблокировано`,
      );
    } else if (op.pauseRequested || row.paused === true) {
      terminate(
        state,
        row,
        'interrupted',
        'Применение настроек прервано паузой',
        `${op.code} · ответ устройства не засчитан; после продолжения примените настройки повторно`,
      );
    } else if (!p || row.bound?.[op.code] !== op.deviceId) {
      terminate(
        state,
        row,
        'interrupted',
        'Применение настроек прервано',
        `${op.code} · ${CHECK_TEXT.interrupted}`,
      );
    } else {
      terminate(
        state,
        row,
        'applied',
        'Настройки применены к устройству',
        `${p.code} · ${settingsSummary(p)}`,
      );
      row.deviceSettingsApplied = {
        ...(row.deviceSettingsApplied || {}),
        [p.code]: {
          deviceId: op.deviceId,
          hash: settingsHash(p),
          actorId: op.actorId,
          at: new Date().toISOString(),
          revision: state.revision,
        },
      };
      reconcileDeviceStage(state, row, op.actorId as string);
    }
    save(state);
  }
  function bump(state: CabinetState) {
    if (!Number.isSafeInteger(state.revision + 1)) {
      throw new ApiError('VALIDATION', 'Исчерпан счётчик ревизий');
    }
    state.revision++;
  }
  function locate(state: CabinetState, request: DeviceCheckRequest) {
    // Отсутствующую строку отклоняет devicePairingReason («Квартира не найдена»).
    const row = state.rows.find((item) => item.id === request.rowId) as Row;
    const reason = devicePairingReason(state, row, request.actorId as string);
    if (reason) throw new ApiError('BLOCKED', reason);
    const found = devicePositions(row, state.templates).filter((p) => p.code === request.code);
    if (found.length !== 1) {
      throw new ApiError('VALIDATION', 'Выберите позицию устройства из состава квартиры');
    }
    const p = found[0];
    if (!text(row.bound?.[p.code])) throw new ApiError('BLOCKED', CHECK_TEXT.bindFirst);
    return { row, p };
  }
  function begin(request: DeviceCheckRequest) {
    if (request.role !== 'tech') {
      throw new ApiError('FORBIDDEN', 'Рабочее действие доступно только наладчику');
    }
    const state = read();
    if (
      sweep(
        state,
        state.rows.find((item) => item.id === request.rowId),
      )
    )
      save(state);
    if (request.expectedRevision !== state.revision) {
      throw new ApiError('CONFLICT', 'Данные изменились. Повторите рабочее действие.');
    }
    return { state, ...locate(state, request) };
  }
  function notDone(state: CabinetState, row: Row, p: Position) {
    if (positionDone(state, row, p.code)) {
      throw new ApiError('BLOCKED', 'Позиция уже завершена');
    }
  }
  function channelOf(row: Row, p: Position, value: unknown) {
    if (physicalChannels(p) < 2) throw new ApiError('VALIDATION', 'У позиции нет каналов');
    const n = Number(value);
    if (!positionChannels(p).some((ch) => ch.index === n)) {
      throw new ApiError('VALIDATION', 'Неизвестный канал');
    }
    return n;
  }
  function finish(state: CabinetState, row: Row, actorId: string | undefined) {
    const advanced = reconcileDeviceStage(state, row, actorId as string);
    save(state);
    return { revision: state.revision, rowId: row.id, advanced };
  }
  // Повторное чтение после асинхронной операции УД (flowOperation прототипа): контекст должен совпасть.
  function resume(request: DeviceCheckRequest, deviceId: string) {
    const state = read();
    let ctx: ReturnType<typeof locate>;
    try {
      ctx = locate(state, request);
    } catch {
      throw new ApiError('INTERRUPTED', CHECK_TEXT.interrupted);
    }
    if (ctx.row.bound![ctx.p.code] !== deviceId) {
      throw new ApiError('INTERRUPTED', CHECK_TEXT.interrupted);
    }
    return { state, ...ctx };
  }

  return {
    // Долгая операция: команда короткая (запись running + ответ с operation), результат адаптера
    // УД сервер записывает сам. Ответ после паузы/смены привязки не засчитывается (interrupted),
    // поздний ответ после терминального статуса игнорируется. Клиентский таймер ничего не решает.
    async applyDeviceSettings(request: DeviceCheckRequest = {} as DeviceCheckRequest) {
      const { row, p, state } = begin(request);
      notDone(state, row, p);
      const settings = settingsState(row, p);
      if (!settings.list.length) throw new ApiError('VALIDATION', 'У позиции нет настроек');
      if (settings.done) throw new ApiError('BLOCKED', 'Настройки уже применены');
      if (settingsUnresolved(state, row, p.code)) {
        throw new ApiError('OUTCOME_UNRESOLVED', OPERATION_TEXT.unknown);
      }
      const deviceId = row.bound![p.code];
      bump(state);
      const startedAt = Date.now();
      const operation: DeviceOperation = {
        id: `settings-${row.id}-${p.code}-${state.revision}`,
        kind: 'settings',
        code: p.code,
        deviceId,
        actorId: request.actorId,
        status: 'running',
        startedAt: new Date(startedAt).toISOString(),
        deadlineAt: new Date(startedAt + operationTimeout).toISOString(),
        pauseRequested: false,
        revision: state.revision,
      };
      row.deviceOperation = operation;
      note(state, row, request.actorId, 'Применение настроек начато', p.code);
      save(state);
      const settle = Promise.resolve()
        .then(() =>
          (gateway.applySettings as (input: unknown) => unknown)({
            deviceId,
            code: p.code,
            settings: settings.list,
          }),
        )
        .then(
          (result) =>
            (result as { status?: string } | null | undefined)?.status === 'applied'
              ? 'applied'
              : 'unknown',
          () => 'unknown',
        )
        .then((outcome) => completeOperation(operation.id, outcome))
        .catch(() => {});
      if (typeof trackBackground === 'function') trackBackground(operation.id, settle);
      return { revision: state.revision, rowId: row.id, operation: publicOperation(operation) };
    },

    // Узкая read-only проекция для опроса UI (без сброса неопределённости и без снимка реестра).
    async getDeviceOperation(
      { role, actorId, rowId, operationId }: DeviceCheckRequest = {} as DeviceCheckRequest,
    ) {
      if (role !== 'tech') {
        throw new ApiError('FORBIDDEN', 'Рабочее действие доступно только наладчику');
      }
      const state = read();
      const row = state.rows.find((item) => item.id === rowId);
      if (!row) throw new ApiError('NOT_FOUND', 'Квартира не найдена');
      if (row.worker !== actorId) {
        throw new ApiError('FORBIDDEN', 'Действие доступно только назначенному наладчику');
      }
      if (sweep(state, row)) save(state);
      const op = record(row.deviceOperation) ? row.deviceOperation : null;
      if (!op || op.id !== operationId) {
        return { rowId, operationId, status: 'superseded', revision: state.revision };
      }
      return { rowId, revision: state.revision, ...publicOperation(op) };
    },

    async sendDeviceCommand(request: DeviceCheckRequest = {} as DeviceCheckRequest) {
      const { row, p, state } = begin(request);
      notDone(state, row, p);
      if (!['on', 'off'].includes(request.command as string)) {
        throw new ApiError('VALIDATION', 'Неизвестная команда');
      }
      if (!settingsState(row, p).done) throw new ApiError('BLOCKED', 'Сначала примените настройки');
      const multi = physicalChannels(p) > 1;
      const n = multi ? channelOf(row, p, request.channel) : null;
      if (!multi && !isCommandable(p)) {
        throw new ApiError('VALIDATION', 'Прибор не принимает команды');
      }
      const key = multi ? channelKey(p, n as number) : p.code;
      if (multi && (channelDone(row, p, n as number) || row.deviceFailures?.[key])) {
        throw new ApiError('BLOCKED', 'Канал недоступен для проверки');
      }
      const deviceId = row.bound![p.code];
      const result = await duringCheck({ read, save }, state, row, () =>
        (gateway.sendCommand as (input: unknown) => Promise<{ status?: string } | null>)({
          deviceId,
          code: p.code,
          channel: n,
          on: request.command === 'on',
        }),
      );
      if (result?.status !== 'sent') {
        throw new ApiError(
          'OUTCOME_UNKNOWN',
          'Результат команды неизвестен. Обновите данные и повторите.',
        );
      }
      const next = resume(request, deviceId);
      bump(next.state);
      const at = new Date().toISOString();
      const own = evidence(next.row, key);
      const detail = request.command === 'on' ? 'Включено' : 'Выключено';
      next.row.deviceEvidence = {
        ...(next.row.deviceEvidence || {}),
        [key]: {
          ...(record(next.row.deviceEvidence?.[key]) ? next.row.deviceEvidence![key] : {}),
          deviceId,
          state: detail,
          commands: {
            ...own.commands,
            [request.command as string]: { at, actorId: request.actorId, channel: n },
          },
          fresh: { at, detail, channel: n, deviceId, source: 'command' },
        },
      };
      if (multi) {
        note(
          next.state,
          next.row,
          request.actorId,
          'Команда логическому устройству',
          JSON.stringify({ marker: p.code, channel: n, command: request.command }),
        );
      } else {
        note(
          next.state,
          next.row,
          request.actorId,
          'Отправлена команда',
          request.command === 'on' ? 'Включить' : 'Выключить',
        );
      }
      return finish(next.state, next.row, request.actorId);
    },

    // Отметки позиции/канала: functional, printok, device, slot (позиция), commands, event (канал).
    async setDeviceCheck(request: DeviceCheckRequest = {} as DeviceCheckRequest) {
      const { row, p, state } = begin(request);
      const { value } = request;
      const kind = request.kind as string;
      if (typeof value !== 'boolean') throw new ApiError('VALIDATION', 'Укажите значение отметки');
      const multi = physicalChannels(p) > 1;
      const actorId = request.actorId;
      if (['commands', 'event'].includes(kind)) {
        const n = channelOf(row, p, request.channel);
        const key = channelKey(p, n);
        if (channelDone(row, p, n) || row.deviceFailures?.[key]) {
          throw new ApiError('BLOCKED', 'Канал недоступен для проверки');
        }
        if (!settingsState(row, p).done)
          throw new ApiError('BLOCKED', 'Сначала примените настройки');
        const e = evidence(row, key);
        if (value && kind === 'commands' && !(e.commands.on && e.commands.off)) {
          throw new ApiError('BLOCKED', 'Сначала отправьте команды «Включить» и «Выключить»');
        }
        if (value && kind === 'event' && (!e.fresh || e.fresh.channel !== n)) {
          throw new ApiError('BLOCKED', 'Событие этого канала ещё не получено');
        }
        bump(state);
        if (value) mark(state, row, key, kind, actorId);
        else unmark(row, key, [kind]);
        if (checkSet(row, key, 'commands') && checkSet(row, key, 'event')) {
          mark(state, row, key, 'functional', actorId);
        } else {
          unmark(row, key, ['functional']);
        }
        note(
          state,
          row,
          actorId,
          value ? 'Результат канала подтверждён' : 'Подтверждение канала снято',
          channelDescription(p, n),
        );
        return finish(state, row, actorId);
      }
      if (!['functional', 'printok', 'device', 'slot'].includes(kind)) {
        throw new ApiError('VALIDATION', 'Неизвестная отметка');
      }
      notDone(state, row, p);
      if (kind === 'functional') {
        if (multi)
          throw new ApiError('VALIDATION', 'Проверка многоканального прибора — по каналам');
        if (value && !evidence(row, p.code).fresh) {
          throw new ApiError('BLOCKED', 'Сначала получите событие устройства');
        }
        if (value && !settingsState(row, p).done) {
          throw new ApiError('BLOCKED', 'Сначала примените настройки');
        }
      }
      if (kind === 'printok' && value && !checkSet(row, p.code, 'print')) {
        throw new ApiError('BLOCKED', 'Сначала напечатайте наклейки');
      }
      if (['device', 'slot'].includes(kind) && value && !checkSet(row, p.code, 'printok')) {
        throw new ApiError('BLOCKED', 'Сначала подтвердите, что наклейки напечатаны');
      }
      bump(state);
      if (value) {
        mark(state, row, p.code, kind, actorId);
      } else {
        const cascade =
          kind === 'functional'
            ? ['functional', ...LABEL_KINDS]
            : kind === 'printok'
              ? ['printok', 'device', 'slot']
              : [kind];
        unmark(row, p.code, cascade);
      }
      note(
        state,
        row,
        actorId,
        value ? 'Подтверждён результат' : 'Подтверждение снято',
        `${p.code} · ${kind}`,
      );
      return finish(state, row, actorId);
    },

    // Задание печати пары наклеек. Приложение не знает исход печати: «Напечатаны» подтверждает человек.
    async recordDeviceLabelPrint(request: DeviceCheckRequest = {} as DeviceCheckRequest) {
      const { row, p, state } = begin(request);
      notDone(state, row, p);
      const multi = physicalChannels(p) > 1;
      const allowed = multi
        ? positionChannels(p).some((ch) => channelFunctional(row, p, ch.index))
        : checkSet(row, p.code, 'functional');
      if (!allowed) throw new ApiError('BLOCKED', 'Сначала подтвердите проверку устройства');
      bump(state);
      unmark(row, p.code, ['printok', 'device', 'slot']);
      mark(state, row, p.code, 'print', request.actorId);
      if (multi) {
        note(
          state,
          row,
          request.actorId,
          'Печать одной пары общих наклеек',
          `${p.code} · устройство и слот`,
        );
      } else {
        note(state, row, request.actorId, 'Создано задание печати двух наклеек', p.code);
      }
      return finish(state, row, request.actorId);
    },

    async recordChannelFailure(request: DeviceCheckRequest = {} as DeviceCheckRequest) {
      const { row, p, state } = begin(request);
      const n = channelOf(row, p, request.channel);
      const key = channelKey(p, n);
      if (channelDone(row, p, n)) throw new ApiError('BLOCKED', 'Канал уже проверен');
      const observed = typeof request.observed === 'string' ? request.observed.trim() : '';
      if (!observed || observed.length > 1000) {
        throw new ApiError('VALIDATION', 'Опишите наблюдаемый результат (до 1000 символов)');
      }
      bump(state);
      row.deviceFailures = {
        ...(row.deviceFailures || {}),
        [key]: {
          observed,
          deviceId: row.bound![p.code],
          actorId: request.actorId,
          at: new Date().toISOString(),
          revision: state.revision,
        },
      };
      unmark(row, key, ['commands', 'event', 'functional', 'done']);
      unmark(row, p.code, ['functional', 'done']);
      note(state, row, request.actorId, 'Канал не прошёл проверку', observed);
      return finish(state, row, request.actorId);
    },

    async retryChannel(request: DeviceCheckRequest = {} as DeviceCheckRequest) {
      const { row, p, state } = begin(request);
      const n = channelOf(row, p, request.channel);
      const key = channelKey(p, n);
      if (!row.deviceFailures?.[key]) throw new ApiError('BLOCKED', 'У канала нет сбоя');
      bump(state);
      const failures = { ...row.deviceFailures };
      delete failures[key];
      row.deviceFailures = failures;
      if (record(row.deviceEvidence)) {
        const next = { ...row.deviceEvidence };
        delete next[key];
        row.deviceEvidence = next;
      }
      unmark(row, key, ['commands', 'event', 'functional', 'done']);
      note(
        state,
        row,
        request.actorId,
        'Начата повторная проверка канала',
        channelDescription(p, n),
      );
      return finish(state, row, request.actorId);
    },
  };
}
