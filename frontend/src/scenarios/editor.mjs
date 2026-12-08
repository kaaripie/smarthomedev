// Операции диалога редактора сценария над буфером (рабочей копией сценария).
// Перенос из прототипа v8.12: openScenarioEditor, scenarioAddLine, scenarioSetJoin,
// scenarioMoveLine, scenarioDeleteLine, scenarioConditionDevice, scenarioActionDevice,
// scenarioToggleDay, scenarioSpeakerMode, scenarioTargetChanged, scenarioRowTools,
// commitScenario, removeScenario/commitRemoveScenario.
// Все функции чистые: буфер и шаблон не мутируются, возвращаются новые объекты.
// Права (инженер + неопубликованный черновик) проверяет вызывающий слой.

import { readEndpoint } from './model.mjs';
import { EDITOR_TEXT, OPTIONS, REMOVE_TEXT } from './texts.mjs';

const copy = (x) => JSON.parse(JSON.stringify(x));
const SIDES = ['conditions', 'actions'];
const sortConditions = (list) => [
  ...list.filter((c) => c.kind === 'phrase'),
  ...list.filter((c) => !['phrase', 'device'].includes(c.kind)),
  ...list.filter((c) => c.kind === 'device'),
];

/** @param {ReturnType<import('./model.mjs').createScenarioModel>} m */
export function createScenarioEditor(m) {
  /**
   * Открыть буфер: существующий сценарий (index), пример библиотеки (example: индекс или режим)
   * или новый сценарий с одной пустой фразой. Ошибка — { error: 'Нет примера для состава проекта' }.
   */
  function openBuffer(t, { index = null, example = null } = {}) {
    const editing = Number.isInteger(index) && index >= 0 && !!t.scenarios?.[index];
    let buffer = editing
      ? m.normalizeScenarioData(t.scenarios[index], t)
      : example !== null
        ? m.scenarioExample(t, example)
        : m.normalizeScenarioData(
            { name: '', conditions: [{ kind: 'phrase', text: '', join: 'OR' }], actions: [] },
            t,
          );
    if (!buffer) return { error: EDITOR_TEXT.noExample };
    if (!editing) buffer = { ...buffer, id: '' };
    return {
      buffer,
      index: editing ? index : -1,
      title: editing ? EDITOR_TEXT.titleEdit : EDITOR_TEXT.titleNew,
    };
  }

  /** Режим, показываемый бейджем в шапке редактора, по текущему буферу. */
  const bufferMode = (buffer, t) => m.scenarioMode(buffer, t);

  /** Изменение полей строки (ввод в поле). `patch` — частичный объект строки. */
  function patchLine(buffer, side, i, patch) {
    if (!SIDES.includes(side) || !buffer[side]?.[i]) return buffer;
    const next = copy(buffer);
    Object.assign(next[side][i], patch);
    return next;
  }

  const setName = (buffer, name) => ({ ...copy(buffer), name });

  /** Добавить строку; возвращает { buffer, index } (index — для фокуса) либо null. */
  function addLine(buffer, t, side, kind) {
    if (!buffer || !SIDES.includes(side)) return null;
    const next = copy(buffer);
    let item;
    if (side === 'conditions') {
      if (kind === 'phrase') item = { kind, text: '' };
      else if (kind === 'datetime') item = { kind, date: '', time: '09:00', timeZone: 'project' };
      else if (kind === 'weekly')
        item = { kind, time: '09:00', days: [1, 2, 3, 4, 5], timeZone: 'project' };
      else {
        const p = m.scenarioSensors(t)[0];
        if (!p) return null;
        item = { ...m.scenarioDefaultEvent(p), kind: 'device' };
        if (next.conditions.some((c) => c.kind === 'device')) next.deviceLinks.push('OR');
      }
    } else if (kind === 'device') {
      const p = m.scenarioActuators(t)[0];
      if (!p) return null;
      item = { kind, device: p.code, command: 'on', channel: 1 };
    } else if (kind === 'speaker') item = { kind, mode: 'say', target: 'all', text: '' };
    else if (['scenario_status', 'run_scenario'].includes(kind))
      item = {
        kind,
        scenarioId: '',
        ...(kind === 'scenario_status' ? { status: 'disabled' } : {}),
      };
    else item = kind === 'delay' ? { kind, seconds: 5 } : { kind, text: '' };
    next[side].push(item);
    if (side === 'conditions') next.conditions = sortConditions(next.conditions);
    return { buffer: next, index: next[side].indexOf(item) };
  }

  /** Недоступные пункты меню добавления (нет датчиков/исполнителей/колонок в шаблоне). */
  const addMenuDisabled = (t) => ({
    conditions: { device: !m.scenarioSensors(t).length },
    actions: { device: !m.scenarioActuators(t).length, speaker: !m.scenarioSpeakers(t).length },
  });

  function setJoin(buffer, slot, value) {
    if (slot < 0 || slot >= buffer.deviceLinks.length) return buffer;
    const next = copy(buffer);
    next.deviceLinks[slot] = value === 'AND' ? 'AND' : 'OR';
    return next;
  }

  /** Доступность инструментов строки: ↑/↓ только для событий устройств и действий. */
  function rowTools(buffer, side, i) {
    const list = buffer[side];
    const movable = side === 'actions' || list[i].kind === 'device';
    const up =
      movable && (side === 'actions' ? i > 0 : list.slice(0, i).some((c) => c.kind === 'device'));
    const down =
      movable &&
      (side === 'actions'
        ? i < list.length - 1
        : list.slice(i + 1).some((c) => c.kind === 'device'));
    return { movable, up, down };
  }

  /**
   * Переместить строку внутри своего класса (фразы/расписания/устройства).
   * Как в прототипе: связи И/ИЛИ (deviceLinks) остаются на своих позициях.
   * Возвращает { buffer, index } либо null.
   */
  function moveLine(buffer, side, i, direction) {
    if (!buffer || !SIDES.includes(side)) return null;
    const next = copy(buffer);
    const list = next[side];
    const category = side === 'conditions' ? m.scenarioConditionClass(list[i]) : null;
    let to = i + direction;
    if (side === 'conditions')
      while (to >= 0 && to < list.length && m.scenarioConditionClass(list[to]) !== category)
        to += direction;
    if (to < 0 || to >= list.length) return null;
    [list[i], list[to]] = [list[to], list[i]];
    return { buffer: next, index: to };
  }

  function deleteLine(buffer, side, i) {
    if (!buffer || !SIDES.includes(side) || !buffer[side]?.[i]) return buffer;
    const next = copy(buffer);
    if (side === 'conditions' && next.conditions[i].kind === 'device') {
      const k = next.conditions.slice(0, i).filter((c) => c.kind === 'device').length;
      next.deviceLinks.splice(Math.max(0, k - 1), 1);
    }
    next[side].splice(i, 1);
    return next;
  }

  /** Выбор устройства условия: событие сбрасывается к умолчанию для типа устройства. */
  function conditionDevice(buffer, t, i, value) {
    const ref = readEndpoint(value);
    const next = copy(buffer);
    next.conditions[i] = {
      ...m.scenarioDefaultEvent(t.positions.find((p) => p.code === ref.device)),
      kind: 'device',
      channel: ref.channel,
    };
    return next;
  }

  function actionDevice(buffer, i, value) {
    const ref = readEndpoint(value);
    const next = copy(buffer);
    next.actions[i].device = ref.device;
    next.actions[i].channel = ref.channel;
    return next;
  }

  function toggleDay(buffer, i, day) {
    const next = copy(buffer);
    const c = next.conditions[i];
    c.days = c.days.includes(day)
      ? c.days.filter((d) => d !== day)
      : [...c.days, day].sort((a, b) => a - b);
    return next;
  }

  /** Режим колонки; при «Выполнит команду» вместо «Все колонки» подставляется первая колонка. */
  function speakerMode(buffer, t, i, value) {
    const next = copy(buffer);
    const a = next.actions[i];
    a.mode = value === 'command' ? 'command' : 'say';
    if (a.mode === 'command' && a.target === 'all') a.target = m.scenarioSpeakers(t)[0]?.code || '';
    return next;
  }

  const targetScenario = (buffer, i, scenarioId) => patchLine(buffer, 'actions', i, { scenarioId });

  // ---------- Списки выбора ----------
  const conditionDeviceOptions = (t) => m.sortedEndpoints(t, m.scenarioSensors(t));
  const actionDeviceOptions = (t) => m.sortedEndpoints(t, m.scenarioActuators(t));
  /** Колонки: «Все колонки» доступно только для режима «Произнесёт фразу». */
  const speakerTargetOptions = (t, mode) => [
    ...(mode === 'say'
      ? [{ value: 'all', code: '', name: EDITOR_TEXT.allSpeakers, room: '', roomId: '' }]
      : []),
    ...m.sortedEndpoints(t, m.scenarioSpeakers(t)),
  ];
  /** Сценарии проекта для действий; для «Выполнить сценарий» текущий сценарий исключается. */
  const targetScenarioOptions = (t, buffer, kind) => [
    ['', EDITOR_TEXT.chooseScenario],
    ...(t.scenarios || [])
      .filter((q) => kind !== 'run_scenario' || q.id !== buffer.id)
      .map((q) => [q.id, q.name]),
  ];
  /** Значения события по типу устройства условия. */
  function conditionValueOptions(t, condition) {
    const kind = m.conditionValueKind(t, condition.device);
    if (kind === 'temperature') return { operators: OPTIONS.temperatureOperator, values: null };
    return {
      operators: null,
      values:
        kind === 'state'
          ? OPTIONS.stateEvent
          : kind === 'motion'
            ? OPTIONS.motionEvent
            : kind === 'door'
              ? OPTIONS.doorEvent
              : OPTIONS.leakEvent,
    };
  }

  // ---------- Сохранение и удаление ----------
  /**
   * «Сохранить сценарий». Ошибки → { errors } (показываются блоком над формой, диалог не закрывается).
   * Успех → { scenarios, scenario }: новый список сценариев шаблона, все перенормализованы.
   * Сохранение в черновик (markDirty → «Сохранить черновик») делает редактор шаблона.
   * @param {(prefix: string) => string} nextId генератор id («sc» + счётчик в прототипе)
   */
  function commitScenario(t, buffer, index, nextId) {
    const sc = m.normalizeScenarioData({ ...buffer, name: String(buffer.name || '').trim() }, t);
    const errors = m.scenarioErrors(sc, t);
    if (errors.length) return { errors };
    const list = [...(t.scenarios || [])];
    if (!(index >= 0)) {
      sc.id = nextId('sc');
      list.push(sc);
    } else list[index] = sc;
    const next = { ...t, scenarios: list };
    const scenarios = list.map((x) => m.normalizeScenarioData(x, next));
    return { scenarios, scenario: scenarios[index >= 0 ? index : scenarios.length - 1] };
  }

  /** Шаг 1 удаления: блокирующее окно «Сценарий используется» или подтверждение. */
  function removalPrompt(t, index) {
    const target = t.scenarios?.[index];
    if (!target) return null;
    const users = m.scenarioDependents(t, target.id);
    if (users.length)
      return {
        kind: 'blocked',
        title: REMOVE_TEXT.usedTitle,
        text: REMOVE_TEXT.used(users.map((x) => x.name)),
      };
    return {
      kind: 'confirm',
      title: REMOVE_TEXT.confirmTitle,
      text: REMOVE_TEXT.confirm(target.name),
      confirmLabel: REMOVE_TEXT.confirmLabel,
    };
  }

  /** Шаг 2: удаление после подтверждения с повторной проверкой ссылок. */
  function removeScenario(t, index) {
    const target = t.scenarios?.[index];
    if (!target) return { prompt: null };
    if (m.scenarioDependents(t, target.id).length) return { prompt: removalPrompt(t, index) };
    return { scenarios: t.scenarios.filter((_, k) => k !== index) };
  }

  /** Блокировка удаления позиции шаблона, используемой сценариями (текст тоста). */
  function positionRemovalBlock(t, code) {
    const used = m.scenariosUsing(t, code);
    return used.length ? REMOVE_TEXT.positionUsed(used.map((x) => x.name)) : '';
  }

  return {
    openBuffer,
    bufferMode,
    patchLine,
    setName,
    addLine,
    addMenuDisabled,
    setJoin,
    rowTools,
    moveLine,
    deleteLine,
    conditionDevice,
    actionDevice,
    toggleDay,
    speakerMode,
    targetScenario,
    conditionDeviceOptions,
    actionDeviceOptions,
    speakerTargetOptions,
    targetScenarioOptions,
    conditionValueOptions,
    commitScenario,
    removalPrompt,
    removeScenario,
    positionRemovalBlock,
  };
}
