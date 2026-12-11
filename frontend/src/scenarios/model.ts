// Модель сценариев шаблона (schema 3) — чистые функции без сети, DOM и глобального состояния.
// Перенос 1:1 из прототипа v8.12 (ref/proto.js): scenarioActuators … scenariosUsing,
// sortedEndpoints/endpoint/ensureChannels (только чтение), scenarioExampleLibrary.
// Шаблон `t` — объект { positions, rooms, scenarios, … } в форме прототипа; не мутируется.

import type {
  Position,
  ScenarioAction,
  ScenarioCondition,
  ScenarioInput,
  Template,
} from '../types/domain.ts';
import type { CatalogPositionRef, DeviceCatalogAdapter } from './catalog.ts';
import { LIST_TEXT, MODE, SCENARIO_ERRORS as E } from './texts.ts';

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/** Шаблон в той мере, в какой его читает модель сценариев. */
export type ScenarioTemplate = Partial<
  Pick<Template, 'positions' | 'rooms' | 'scenarios' | 'groups'>
>;
type MaybeTemplate = ScenarioTemplate | null | undefined;
/** Строка сценария до нормализации: поля прежних форматов не типизированы. */
type LooseRow = Record<string, unknown>;

/** Результат normalizeScenarioData. */
export interface NormalizedScenario extends ScenarioInput {
  id: string;
  name: string;
  schema: 3;
  logicOrder: string;
  deviceLinks: string[];
  conditions: ScenarioCondition[];
  actions: ScenarioAction[];
  voicePhrases: string[];
  voicePhrase: string;
  events: ScenarioCondition[];
  trigger: string;
  action: string;
  mode?: string;
}

export type ScenarioModel = ReturnType<typeof createScenarioModel>;
const STATE = ['switch', 'relay'];
const SENSOR = ['switch', 'relay', 'motion', 'leak', 'door', 'climate'];
const COMMAND_KINDS = [
  'device',
  'group',
  'push',
  'sms',
  'speaker',
  'scenario_status',
  'run_scenario',
];
/** Команды группы: общие для её типа (исполнительные switch/relay – вкл./выкл.). */
const GROUP_COMMANDS = ['on', 'off'];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function createScenarioModel(catalog: DeviceCatalogAdapter) {
  const { categoryOf, physicalChannels, channelLabel } = catalog;
  const positions = (t: MaybeTemplate) => t?.positions || [];
  const position = (t: MaybeTemplate, code: string) => positions(t).find((p) => p.code === code);

  // ---------- Устройства и каналы ----------
  const scenarioActuators = (t: MaybeTemplate) =>
    positions(t).filter((p) => STATE.includes(categoryOf(p)));
  const scenarioSensors = (t: MaybeTemplate) =>
    positions(t).filter((p) => SENSOR.includes(categoryOf(p)));
  const scenarioSpeakers = (t: MaybeTemplate) =>
    positions(t).filter((p) => catalog.headKind(p) === 'speaker');
  const scenarioChannels = (p: CatalogPositionRef) =>
    Array.from({ length: physicalChannels(p) }, (_, i) => i + 1);

  const roomName = (t: MaybeTemplate, id: string | undefined) =>
    (t?.rooms || []).find((r) => r.id === id)?.name || LIST_TEXT.noRoom;
  const channelKey = (p: Position, n: number) => p.code + '~' + n;

  /** Логические каналы многоканального устройства (ensureChannels прототипа без мутации). */
  function logicalChannels(p: Position) {
    if (physicalChannels(p) < 2) return [];
    const old = Array.isArray(p.channels) ? p.channels : [];
    return Array.from({ length: physicalChannels(p) }, (_, i) => {
      const x = old.find((x2) => Number(x2.index) === i + 1) || old[i] || {};
      const label = channelLabel(p, i + 1);
      return {
        id: channelKey(p, i + 1),
        index: i + 1,
        name: String(x.name || (i === 0 ? p.name : p.name + ' · ' + label.toLowerCase())),
        room: String(x.room || p.room || 'r0'),
      };
    });
  }

  /** Логическое устройство по коду (`S1` или `S1~2`) и номеру канала; null — нет позиции. */
  function endpoint(t: MaybeTemplate, code: string, n = 1) {
    const p = position(t, String(code).split('~')[0]);
    if (!p) return null;
    if (physicalChannels(p) < 2) return { ...p, key: p.code, physical: p, index: 1 };
    const channels = logicalChannels(p);
    const index = Number(String(code).split('~')[1] || n);
    const ch = channels.find((c) => c.index === index) || channels[0];
    return { ...p, ...ch, code: p.code, key: ch.id, physical: p, index: ch.index };
  }

  /** Пункты выбора устройства: { value, name, roomId, room } по порядку комнат шаблона. */
  function sortedEndpoints(t: MaybeTemplate, ps: Position[]) {
    const all = ps.flatMap((p) =>
      physicalChannels(p) > 1
        ? logicalChannels(p).map((c) => ({
            value: channelKey(p, c.index),
            name: c.name,
            roomId: c.room,
            room: roomName(t, c.room),
          }))
        : [{ value: p.code, name: p.name, roomId: p.room, room: roomName(t, p.room) }],
    );
    const order = new Map<string | undefined, number>(
      (t?.rooms || []).map((r, idx) => [r.id, idx]),
    );
    return all.sort((a, b) => (order.get(a.roomId) ?? 9999) - (order.get(b.roomId) ?? 9999));
  }

  function endpointValue(t: MaybeTemplate, code: string, n = 1) {
    const p = position(t, code);
    // Больше одного канала бывает только у найденной позиции.
    return physicalChannels(p) > 1 ? channelKey(p as Position, n) : code;
  }

  // ---------- Группы устройств (цель команды) ----------
  const groups = (t: MaybeTemplate) => (Array.isArray(t?.groups) ? t.groups : []);

  /**
   * Группа шаблона как цель команды: участники { device, channel } и признак ok – группа
   * существует, в ней ≥ 2 каналов и все они исполнительные (вкл./выкл.).
   */
  function groupTarget(t: MaybeTemplate, id: string | undefined) {
    const group = groups(t).find((g) => g.id === id);
    if (!group) return null;
    const members = group.members.map(readEndpoint);
    const ps = members.map((x) => position(t, x.device));
    const ok =
      members.length >= 2 &&
      ps.every(
        (p, i) =>
          p && STATE.includes(categoryOf(p)) && scenarioChannels(p).includes(members[i].channel),
      );
    return { group, members, positions: ps.filter((p): p is Position => Boolean(p)), ok };
  }

  /** Группы, доступные целью действия «Устройство» (значение пункта – 'group:' + id). */
  const scenarioGroupTargets = (t: MaybeTemplate) =>
    groups(t).filter((g) => groupTarget(t, g.id)?.ok);

  // ---------- События и тексты ----------
  function scenarioDefaultEvent(p: Position | undefined) {
    const c = categoryOf(p);
    return {
      device: p?.code || '',
      property:
        c === 'motion'
          ? 'motion'
          : c === 'leak'
            ? 'leak'
            : c === 'door'
              ? 'door'
              : c === 'climate'
                ? 'temperature'
                : 'state',
      operator: c === 'climate' ? 'gt' : 'eq',
      value: c === 'climate' ? '25' : STATE.includes(c) ? 'on' : 'detected',
      channel: 1,
    };
  }

  /** Вид значения условия устройства: 'temperature' | 'state' | 'motion' | 'door' | 'leak'. */
  function conditionValueKind(t: MaybeTemplate, code: string) {
    const c = categoryOf(position(t, code));
    if (c === 'climate') return 'temperature';
    if (STATE.includes(c)) return 'state';
    if (c === 'motion' || c === 'door') return c;
    return 'leak';
  }

  // ---------- Режим и граф запусков ----------
  function scenarioIsOnline(
    raw: ScenarioInput,
    t: ScenarioTemplate,
    seen = new Set<string>(),
  ): boolean {
    const id = raw.id || '__new__';
    if (seen.has(id)) return false;
    seen.add(id);
    return (raw.actions || []).some(
      (a) =>
        ['push', 'sms'].includes((a.kind || a.type) as string) ||
        (a.kind === 'run_scenario' &&
          (() => {
            const target = (t.scenarios || []).find((sc) => sc.id === a.scenarioId);
            return target && scenarioIsOnline(target, t, new Set(seen));
          })()),
    );
  }
  const scenarioMode = (raw: ScenarioInput, t: ScenarioTemplate) =>
    scenarioIsOnline(raw, t) ? MODE.CLOUD : MODE.LOCAL;

  function scenarioRunCycle(raw: ScenarioInput, t: ScenarioTemplate) {
    const root = raw.id || '__new__';
    const all = new Map<string, ScenarioInput>((t.scenarios || []).map((sc) => [sc.id, sc]));
    all.set(root, raw);
    function visit(id: string, path: Set<string>): boolean {
      if (path.has(id)) return true;
      const sc = all.get(id);
      if (!sc) return false;
      const next = new Set(path);
      next.add(id);
      return (sc.actions || [])
        .filter((a) => a.kind === 'run_scenario')
        .some((a) => visit(a.scenarioId as string, next));
    }
    return visit(root, new Set());
  }

  // ---------- Нормализация ----------
  function normalizeScenarioData(raw: ScenarioInput | null | undefined, t: MaybeTemplate) {
    const sc = copy(raw || {}) as ScenarioInput;
    let conditions: LooseRow[];
    if (Array.isArray(sc.conditions)) conditions = sc.conditions as unknown as LooseRow[];
    else {
      // Миграция старых форматов: voicePhrase(s) + events | trigger, eventLogic.
      const phrases = Array.isArray(sc.voicePhrases)
        ? sc.voicePhrases
        : sc.voicePhrase
          ? [sc.voicePhrase]
          : [];
      let events: LooseRow[] = Array.isArray(sc.events) ? sc.events : [];
      if (!Array.isArray(sc.events) && sc.trigger) {
        const p = position(t, sc.trigger as string);
        if (p && categoryOf(p) !== 'head') events = [scenarioDefaultEvent(p)];
      }
      conditions = [
        ...phrases.map((text) => ({ kind: 'phrase', text })),
        ...events.map((e) => ({ ...e, kind: 'device' })),
      ].map((c) => ({ ...c, join: sc.eventLogic || 'OR' }));
    }
    let links: string[] = Array.isArray(sc.deviceLinks)
      ? sc.deviceLinks.map(String)
      : conditions
          .filter((c) => (c.kind || c.type || 'device') === 'device')
          .slice(1)
          .map((c) => String(c.join || 'OR'));
    let normalized: ScenarioCondition[] = conditions.map((c): ScenarioCondition => {
      const kind = String(c.kind || c.type || 'device');
      if (kind === 'phrase') return { kind, text: String(c.text || '').trim() };
      if (kind === 'datetime')
        return {
          kind,
          date: String(c.date || ''),
          time: String(c.time || ''),
          timeZone: 'project',
        };
      if (kind === 'weekly')
        return {
          kind,
          time: String(c.time || ''),
          days: [...new Set((Array.isArray(c.days) ? c.days : []).map(Number))].sort(
            (a, b) => a - b,
          ),
          timeZone: 'project',
        };
      return {
        kind,
        device: String(c.device || ''),
        property: String(c.property || ''),
        operator: String(c.operator || 'eq'),
        value: String(c.value ?? ''),
        channel: Number(c.channel || 1),
      };
    });
    // Порядок: фразы → расписания и прочее → события устройств.
    normalized = [
      ...normalized.filter((c) => c.kind === 'phrase'),
      ...normalized.filter((c) => !['phrase', 'device'].includes(c.kind)),
      ...normalized.filter((c) => c.kind === 'device'),
    ];
    const count = normalized.filter((c) => c.kind === 'device').length;
    links = links.slice(0, Math.max(0, count - 1));
    while (links.length < count - 1) links.push('OR');
    const original: LooseRow[] = Array.isArray(sc.actions)
      ? (sc.actions as unknown as LooseRow[])
      : sc.action
        ? [{ device: sc.action, command: sc.actionCommand || 'on', channel: 1 }]
        : [];
    const actions = original.map((a): ScenarioAction => {
      const kind = String(a.kind || a.type || 'device');
      if (kind === 'delay') return { kind, seconds: Number(a.seconds ?? '') };
      if (['push', 'sms'].includes(kind)) return { kind, text: String(a.text || '').trim() };
      if (kind === 'speaker')
        return {
          kind,
          mode: a.mode === 'command' ? 'command' : 'say',
          target: String(a.target || 'all'),
          text: String(a.text || '').trim(),
        };
      if (kind === 'group')
        return { kind, group: String(a.group || ''), command: String(a.command || '') };
      if (['scenario_status', 'run_scenario'].includes(kind))
        return {
          kind,
          scenarioId: String(a.scenarioId || ''),
          ...(kind === 'scenario_status'
            ? { status: a.status === 'disabled' ? 'disabled' : 'enabled' }
            : {}),
        };
      return {
        kind,
        device: String(a.device || ''),
        command: String(a.command || ''),
        channel: Number(a.channel || 1),
      };
    });
    const voicePhrases = normalized.filter((c) => c.kind === 'phrase').map((c) => c.text as string);
    const events = normalized.filter((c) => c.kind === 'device');
    const out: NormalizedScenario = {
      ...sc,
      id: String(sc.id || ''),
      name: String(sc.name || ''),
      schema: 3,
      logicOrder: 'or-of-and-groups',
      deviceLinks: links,
      conditions: normalized,
      actions,
      // Производные поля совместимости со старыми потребителями.
      voicePhrases,
      voicePhrase: voicePhrases[0] || '',
      events,
      trigger: events[0]?.device || '',
      action: actions.find((a) => a.kind === 'device')?.device || '',
    };
    // Как в эталоне: без шаблона ссылка «Выполнить сценарий» упадёт на t.scenarios.
    out.mode = scenarioMode(out, t as ScenarioTemplate);
    delete out.head;
    delete out.eventLogic;
    return out;
  }

  // ---------- Валидация ----------
  /** Список ошибок сценария (без повторов, порядок прототипа). Пусто — сценарий валиден. */
  function scenarioErrors(raw: ScenarioInput, t: ScenarioTemplate) {
    const sc = normalizeScenarioData(raw, t);
    const errors: string[] = [];
    if (!sc.name.trim()) errors.push(E.nameRequired);
    if (sc.name.length > 160) errors.push(E.nameTooLong);
    if (!sc.conditions.length) errors.push(E.noCondition);
    if (!sc.actions.some((a) => COMMAND_KINDS.includes(a.kind))) errors.push(E.noAction);
    if (sc.conditions.length > 50 || sc.actions.length > 100) errors.push(E.tooManyRows);
    if (sc.voicePhrases.some((p) => !p || p.length > 300)) errors.push(E.phrases);
    if (sc.deviceLinks.some((x) => !['OR', 'AND'].includes(x))) errors.push(E.links);
    // После нормализации у строки есть все поля её вида; ветки ниже читают только их.
    for (const e of sc.conditions as Required<ScenarioCondition>[]) {
      if (e.kind === 'phrase') continue;
      if (['datetime', 'weekly'].includes(e.kind)) {
        if (!TIME_RE.test(e.time)) errors.push(E.time);
        if (e.kind === 'datetime') {
          const d = new Date(e.date + 'T12:00:00Z');
          if (
            !/^\d{4}-\d{2}-\d{2}$/.test(e.date) ||
            !Number.isFinite(d.getTime()) ||
            d.toISOString().slice(0, 10) !== e.date
          )
            errors.push(E.date);
        } else if (!e.days.length || e.days.some((d) => !Number.isInteger(d) || d < 1 || d > 7))
          errors.push(E.days);
        continue;
      }
      if (e.kind !== 'device') {
        errors.push(E.unknownCondition);
        continue;
      }
      const p = scenarioSensors(t).find((p2) => p2.code === e.device);
      if (!p) {
        errors.push(E.badSensor(e.device));
        continue;
      }
      const def = scenarioDefaultEvent(p);
      if (e.property !== def.property || !scenarioChannels(p).includes(e.channel))
        errors.push(E.eventChannel(e.device));
      if (e.property === 'temperature') {
        if (
          !['eq', 'gt', 'lt'].includes(e.operator) ||
          e.value.trim() === '' ||
          !Number.isFinite(Number(e.value))
        )
          errors.push(E.temperature);
      } else if (
        e.operator !== 'eq' ||
        !(STATE.includes(categoryOf(p)) ? ['on', 'off'] : ['detected', 'clear']).includes(e.value)
      )
        errors.push(E.badEvent(e.device));
    }
    for (const [i, a] of (sc.actions as Required<ScenarioAction>[]).entries()) {
      if (a.kind === 'device') {
        const p = scenarioActuators(t).find((p2) => p2.code === a.device);
        if (!p || !['on', 'off'].includes(a.command) || !scenarioChannels(p).includes(a.channel))
          errors.push(E.deviceAction(a.device));
      } else if (a.kind === 'group') {
        // Расформированная или изменённая группа – ошибка в предпросмотре публикации.
        const g = groupTarget(t, a.group);
        if (!g?.ok) errors.push(E.groupMissing);
        else if (!GROUP_COMMANDS.includes(a.command)) errors.push(E.groupCommand(g.group.name));
      } else if (['push', 'sms'].includes(a.kind)) {
        if (!a.text || a.text.length > 1000) errors.push(E.messageText(a.kind));
      } else if (a.kind === 'delay') {
        if (!Number.isInteger(a.seconds) || a.seconds < 1 || a.seconds > 86400)
          errors.push(E.delayRange);
        if (i === 0 || i === sc.actions.length - 1 || sc.actions[i - 1]?.kind === 'delay')
          errors.push(E.delayPlace);
      } else if (a.kind === 'speaker') {
        if (!a.text || a.text.length > 1000) errors.push(E.speakerText);
        if (a.target === 'all') {
          if (a.mode === 'command') errors.push(E.speakerCommandAll);
          if (!scenarioSpeakers(t).length) errors.push(E.noSpeakers);
        } else if (!scenarioSpeakers(t).some((p) => p.code === a.target))
          errors.push(E.speakerTarget);
      } else if (['scenario_status', 'run_scenario'].includes(a.kind)) {
        if (!(t.scenarios || []).some((x) => x.id === a.scenarioId)) errors.push(E.targetScenario);
      } else errors.push(E.unknownAction);
    }
    if (scenarioRunCycle(sc, t)) errors.push(E.cycle);
    if (sc.mode === MODE.LOCAL) {
      const refs = [
        ...sc.conditions.filter((c) => c.kind === 'device'),
        ...sc.actions.filter((a) => a.kind === 'device'),
      ]
        .map((x) => position(t, x.device as string))
        .concat(
          sc.actions
            .filter((a) => a.kind === 'group')
            .flatMap((a) => groupTarget(t, a.group)?.positions || []),
        )
        .filter((p): p is Position => Boolean(p));
      const heads = new Set(refs.map((p) => p.parent || p.code));
      if (heads.size > 1) errors.push(E.oneHead);
    }
    return [...new Set(errors)];
  }

  // ---------- Ссылки на позиции и другие сценарии ----------
  /**
   * Коды позиций, на которые ссылается сценарий (устройства условий/действий и колонки).
   * С шаблоном t – и устройства групп-целей.
   */
  function scenarioReferences(raw: ScenarioInput, t?: MaybeTemplate) {
    return [
      ...new Set(
        [
          ...(raw.conditions || []).filter((c) => c.kind === 'device').map((c) => c.device),
          ...(raw.actions || []).filter((a) => a.kind === 'device').map((a) => a.device),
          ...(raw.actions || [])
            .filter((a) => a.kind === 'group')
            .flatMap((a) => groupTarget(t, a.group)?.members.map((x) => x.device) || []),
          ...(raw.actions || [])
            .filter((a) => a.kind === 'speaker' && a.target !== 'all')
            .map((a) => a.target),
        ].filter((x): x is string => Boolean(x)),
      ),
    ];
  }

  /** Сценарии шаблона, использующие позицию `code` (блокирует удаление позиции). */
  function scenariosUsing(t: ScenarioTemplate, code: string) {
    return (t.scenarios || []).filter((raw) => {
      const sc = normalizeScenarioData(raw, t);
      return (
        sc.conditions.some((c) => c.kind === 'device' && c.device === code) ||
        sc.actions.some(
          (x) =>
            (x.kind === 'device' && x.device === code) ||
            (x.kind === 'speaker' && x.target === code),
        )
      );
    });
  }

  /** Другие сценарии, ссылающиеся на `id` действиями «Выполнить сценарий»/«Статус сценария». */
  function scenarioDependents(t: ScenarioTemplate, id: string) {
    return (t.scenarios || []).filter(
      (sc) =>
        sc.id !== id &&
        (sc.actions || []).some(
          (a) => ['run_scenario', 'scenario_status'].includes(a.kind) && a.scenarioId === id,
        ),
    );
  }

  // ---------- Представление рецепта (список, UC-09) ----------
  const scenarioConditionClass = (c: ScenarioCondition) =>
    c.kind === 'phrase' ? 'phrase' : c.kind === 'device' ? 'device' : 'schedule';

  /** Группы событий устройств: ИЛИ между группами, И внутри группы. Элементы — { c, i }. */
  function scenarioGroups(sc: Pick<NormalizedScenario, 'conditions' | 'deviceLinks'>) {
    const devices = sc.conditions.map((c, i) => ({ c, i })).filter((o) => o.c.kind === 'device');
    const groups: Array<Array<{ c: ScenarioCondition; i: number }>> = [];
    devices.forEach((o, k) => {
      if (!k || sc.deviceLinks[k - 1] !== 'AND') groups.push([]);
      groups[groups.length - 1].push(o);
    });
    return groups;
  }

  function scenarioScheduleParts(c: ScenarioCondition) {
    const days = ['', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
    if (c.kind === 'datetime') {
      const d = String(c.date || '').split('-');
      return [
        'Дата и время:',
        (d.length === 3 ? d[2] + '.' + d[1] + '.' + d[0] : c.date) + ' · ' + c.time,
      ];
    }
    return ['Время и день:', (c.days || []).map((d) => days[d]).join(', ') + ' · ' + c.time];
  }

  function scenarioEventText(e: ScenarioCondition) {
    const value = String(e.value);
    if (e.property === 'motion') return value === 'detected' ? 'есть движение' : 'движения нет';
    if (e.property === 'leak') return value === 'detected' ? 'есть протечка' : 'протечки нет';
    if (e.property === 'door') return value === 'detected' ? 'открыто' : 'закрыто';
    if (e.property === 'temperature')
      return (
        'температура ' +
        (({ gt: 'выше', lt: 'ниже', eq: 'равна' } as Record<string, string>)[
          e.operator as string
        ] || '') +
        ' ' +
        value +
        ' °C'
      );
    return value === 'on' ? 'включено' : 'выключено';
  }

  function scenarioActionText(x: ScenarioAction) {
    if (x.kind === 'speaker')
      return (x.mode === 'say' ? 'Произнести: ' : 'Выполнить команду: ') + x.text;
    if (x.kind === 'scenario_status')
      return 'Статус: ' + (x.status === 'enabled' ? 'включен' : 'отключен');
    if (x.kind === 'run_scenario') return 'Выполнить сценарий';
    if (x.kind === 'delay') return 'Подождать ' + x.seconds + ' с';
    if (x.kind === 'push') return 'Push: ' + x.text;
    if (x.kind === 'sms') return 'SMS: ' + x.text;
    return x.command === 'on'
      ? 'Включить'
      : x.command === 'off'
        ? 'Выключить'
        : 'Команда не задана';
  }

  /** Подпись устройства в рецепте: имя логического устройства и комната (или «Нет позиции»). */
  function scenarioDeviceLabel(t: MaybeTemplate, code: string, channel = 1) {
    const ep = endpoint(t, code, channel);
    return { name: ep?.name || LIST_TEXT.noPosition, room: ep ? roomName(t, ep.room) : '' };
  }

  /**
   * Модель отображения рецепта (scenarioRecipeHTML): ошибки, нефразовые условия,
   * группы событий и шаги ТОГДА. Разметку строит UI.
   */
  function scenarioRecipeView(t: ScenarioTemplate, raw: ScenarioInput) {
    const sc = normalizeScenarioData(raw, t);
    const issues = scenarioErrors(sc, t);
    const nonDevice = sc.conditions
      .filter((c) => c.kind !== 'device')
      .map((c) =>
        c.kind === 'phrase'
          ? { kind: c.kind, label: 'Фраза:', value: '«' + c.text + '»' }
          : {
              kind: c.kind,
              label: scenarioScheduleParts(c)[0],
              value: scenarioScheduleParts(c)[1],
            },
      );
    const groups = scenarioGroups(sc).map((g) =>
      g.map(({ c }) => ({
        device: scenarioDeviceLabel(t, c.device as string, c.channel),
        event: scenarioEventText(c),
      })),
    );
    const actions = sc.actions.map((x) => {
      if (x.kind === 'device')
        return {
          kind: x.kind,
          target: scenarioDeviceLabel(t, x.device as string, x.channel),
          detail: scenarioActionText(x),
        };
      if (x.kind === 'group') {
        const g = groupTarget(t, x.group)?.group;
        return {
          kind: x.kind,
          target: g
            ? { name: g.name, room: roomName(t, g.room) }
            : { name: LIST_TEXT.groupNotFound, room: '' },
          detail: scenarioActionText(x),
        };
      }
      if (x.kind === 'speaker')
        return {
          kind: x.kind,
          target:
            x.target === 'all'
              ? { name: 'Все колонки', room: '' }
              : scenarioDeviceLabel(t, x.target as string),
          detail: (x.mode === 'say' ? 'Произнести: ' : 'Выполнить команду: ') + x.text,
        };
      if (['scenario_status', 'run_scenario'].includes(x.kind))
        return {
          kind: x.kind,
          target: {
            name:
              (t.scenarios || []).find((q) => q.id === x.scenarioId)?.name ||
              LIST_TEXT.scenarioNotFound,
            room: '',
          },
          detail:
            x.kind === 'run_scenario'
              ? 'Выполнить'
              : 'Статус: ' + (x.status === 'enabled' ? 'включен' : 'отключен'),
        };
      if (['push', 'sms'].includes(x.kind))
        return {
          kind: x.kind,
          target: { name: x.kind === 'push' ? 'Push' : 'SMS', room: '' },
          detail: x.text,
        };
      return { kind: x.kind, target: null, detail: scenarioActionText(x) };
    });
    return {
      scenario: sc,
      issues,
      issuesText: issues.length ? LIST_TEXT.recipeIssues(issues) : '',
      nonDevice,
      // «ИЛИ» между блоком фраз/расписаний и группами устройств.
      orBetweenBlocks: nonDevice.length > 0 && groups.length > 0,
      groups,
      actions,
    };
  }

  // ---------- Библиотека примеров ----------
  function scenarioCleanDelays(actions: ScenarioAction[]) {
    const out: ScenarioAction[] = [];
    for (const x of actions) {
      if (x.kind === 'delay' && (!out.length || out.at(-1)!.kind === 'delay')) continue;
      out.push(x);
    }
    while (out.at(-1)?.kind === 'delay') out.pop();
    return out;
  }

  /** 11 рецептов «Примеры для устройств этого проекта» под состав шаблона (id example_0…10). */
  function scenarioExampleLibrary(t: ScenarioTemplate) {
    const acts = scenarioActuators(t);
    if (!acts.length) return [];
    const head = acts[0].parent;
    const local = acts.filter((p) => p.parent === head);
    const slots = local.flatMap((p) =>
      scenarioChannels(p).map((channel) => ({ device: p.code, channel })),
    );
    const all = acts.flatMap((p) =>
      scenarioChannels(p).map((channel) => ({ device: p.code, channel })),
    );
    const first = slots[0];
    const second = slots[1] || first;
    const motion = scenarioSensors(t).find((p) => categoryOf(p) === 'motion' && p.parent === head);
    const leak = scenarioSensors(t).find((p) => categoryOf(p) === 'leak');
    const speaker = scenarioSpeakers(t)[0];
    const phrase = (text: string) => ({ kind: 'phrase', text });
    const event = (
      p: Position | undefined,
      join = 'OR',
      extra: Partial<ScenarioCondition> = {},
    ) => ({
      ...scenarioDefaultEvent(p),
      kind: 'device',
      join,
      ...extra,
    });
    type Slot = { device: string; channel: number };
    const device = (slot: Slot, command: string) => ({ ...slot, kind: 'device', command });
    const delay = (seconds: number) => ({ kind: 'delay', seconds });
    const push = (text: string) => ({ kind: 'push', text });
    const sms = (text: string) => ({ kind: 'sms', text });
    const say = (text: string, target = 'all') =>
      speaker ? [{ kind: 'speaker', mode: 'say', target, text }] : [];
    const speakerCommand = (text: string) =>
      speaker ? [{ kind: 'speaker', mode: 'command', target: speaker.code, text }] : [];
    const weekly = (time: string, days: number[]) => ({ kind: 'weekly', time, days });
    const datetime = (date: string, time: string) => ({ kind: 'datetime', date, time });
    const run = (i: number) => ({ kind: 'run_scenario', scenarioId: 'example_' + i });
    const status = (i: number, state: string) => ({
      kind: 'scenario_status',
      scenarioId: 'example_' + i,
      status: state,
    });
    const offSequence = (list: Slot[]) =>
      list.flatMap((p, i) => (i ? [delay(2), device(p, 'off')] : [device(p, 'off')]));
    const recipes = [
      {
        name: 'Вечерний свет',
        conditions: [
          phrase('вечерний свет'),
          phrase('уютный вечер'),
          ...(motion ? [event(motion)] : []),
        ],
        actions: [
          device(first, 'on'),
          delay(2),
          device(second, 'on'),
          delay(15),
          device(second, 'off'),
        ],
      },
      {
        name: 'Уходим из дома',
        conditions: [phrase('мы уходим'), phrase('выключи всё'), phrase('никого нет дома')],
        actions: [
          ...offSequence(all.slice(0, 4)),
          push('Сценарий «Уходим из дома» завершён. Свет выключен.'),
        ],
      },
      {
        name: 'Протечка: свет и оповещения',
        conditions: [...(leak ? [event(leak)] : []), phrase('проверка оповещения о протечке')],
        actions: [
          device(first, 'on'),
          push('Обнаружено условие протечки. Проверьте санузел.'),
          delay(15),
          sms('Проверьте квартиру: сработал сценарий защиты от протечки.'),
          device(first, 'off'),
        ],
      },
      {
        name: 'Дежурный свет',
        conditions: [
          phrase('включи дежурный свет'),
          ...(motion ? [event(motion)] : [phrase('ночной маршрут')]),
          event(local[0], 'AND', { value: 'off' }),
        ],
        actions: [
          device(first, 'on'),
          delay(30),
          device(first, 'off'),
          delay(3),
          device(second, 'off'),
        ],
      },
      {
        name: 'Проверка двух каналов с отчётом',
        conditions: [phrase('проверь освещение'), phrase('тест света')],
        actions: [
          device(first, 'on'),
          delay(3),
          device(first, 'off'),
          delay(2),
          device(second, 'on'),
          delay(3),
          device(second, 'off'),
          push('Проверочная последовательность освещения завершена.'),
          sms('Результат сценария освещения: последовательность команд отправлена.'),
        ],
      },
      {
        name: 'Тихий вечер',
        conditions: [
          phrase('тихий вечер'),
          phrase('свет перед сном'),
          phrase('спокойная квартира'),
        ],
        actions: [
          device(first, 'on'),
          delay(5),
          device(second, 'on'),
          delay(20),
          device(first, 'off'),
          delay(5),
          device(second, 'off'),
        ],
      },
      {
        name: 'Будни: утренний свет',
        conditions: [phrase('доброе утро'), weekly('07:30', [1, 2, 3, 4, 5])],
        actions: [
          device(first, 'on'),
          delay(3),
          device(second, 'on'),
          ...say('Доброе утро. Свет включён.'),
        ],
      },
      {
        name: 'Ночной режим',
        conditions: [phrase('спокойной ночи'), weekly('23:00', [1, 2, 3, 4, 5, 6, 7])],
        actions: [
          ...offSequence(all.slice(0, 3)),
          status(0, 'disabled'),
          ...say('Ночной режим включён.'),
        ],
      },
      {
        name: 'Утро: вернуть дневные сценарии',
        conditions: [weekly('06:30', [1, 2, 3, 4, 5, 6, 7])],
        actions: [
          status(0, 'enabled'),
          delay(2),
          run(0),
          ...speakerCommand('включи утренний плейлист'),
        ],
      },
      {
        name: 'Праздничный вечер',
        conditions: [datetime('2026-12-31', '20:00'), phrase('праздничный вечер')],
        actions: [...say('Начинаем праздничный вечер.'), run(5), delay(30), run(0)],
      },
      {
        name: 'Протечка или ночное движение',
        conditions: [
          ...(leak ? [event(leak)] : []),
          ...(motion ? [event(motion, 'OR')] : []),
          event(local[0], 'AND', { value: 'off' }),
          phrase('проверь безопасность'),
        ],
        actions: [
          ...say('Проверьте санузел и свет.'),
          push('Сработало условие безопасности. Проверьте квартиру.'),
          delay(20),
          sms('Сработало условие безопасности. Проверьте квартиру.'),
          run(2),
        ],
      },
    ];
    return recipes.map((sc, i) => normalizeScenarioData({ ...sc, id: 'example_' + i }, t));
  }

  /**
   * Пример для редактора: по индексу или по режиму ('Облачный' | 'Локальный').
   * Ссылки на сценарии, которых нет в шаблоне, убираются вместе с лишними задержками.
   * null — примера нет («Нет примера для состава проекта»).
   */
  function scenarioExample(t: ScenarioTemplate, which?: number | string) {
    const library = scenarioExampleLibrary(t);
    const sc = Number.isInteger(which)
      ? library[which as number]
      : library.find((x) =>
          which === MODE.CLOUD ? x.mode === MODE.CLOUD : x.mode === MODE.LOCAL,
        ) || library[0];
    if (!sc) return null;
    const ids = new Set((t.scenarios || []).map((x) => x.id));
    sc.actions = scenarioCleanDelays(
      sc.actions.filter(
        (x) =>
          !['run_scenario', 'scenario_status'].includes(x.kind) || ids.has(x.scenarioId as string),
      ),
    );
    sc.mode = scenarioMode(sc, t);
    sc.id = '';
    return sc;
  }

  /** Перенормализация всех сценариев шаблона (migrateScenarioData) — новый массив. */
  const migrateScenarios = (t: MaybeTemplate) =>
    Array.isArray(t?.scenarios)
      ? t.scenarios.map((sc) => normalizeScenarioData(sc, t))
      : t?.scenarios;

  /** Ошибки всех сценариев шаблона (как цикл в validateTemplate эталона). */
  const templateScenarioErrors = (t: ScenarioTemplate) =>
    (t.scenarios || []).flatMap((sc) => scenarioErrors(sc, t));

  return {
    catalog,
    templateScenarioErrors,
    scenarioActuators,
    groupTarget,
    scenarioGroupTargets,
    scenarioSensors,
    scenarioSpeakers,
    scenarioChannels,
    logicalChannels,
    endpoint,
    sortedEndpoints,
    endpointValue,
    roomName,
    scenarioDefaultEvent,
    conditionValueKind,
    scenarioIsOnline,
    scenarioMode,
    scenarioRunCycle,
    normalizeScenarioData,
    scenarioErrors,
    scenarioReferences,
    scenariosUsing,
    scenarioDependents,
    scenarioConditionClass,
    scenarioGroups,
    scenarioScheduleParts,
    scenarioEventText,
    scenarioActionText,
    scenarioDeviceLabel,
    scenarioRecipeView,
    scenarioCleanDelays,
    scenarioExampleLibrary,
    scenarioExample,
    migrateScenarios,
  };
}

/** Разбор значения пункта выбора устройства: 'S1~2' → { device: 'S1', channel: 2 }. */
export function readEndpoint(value: unknown) {
  const [device, n] = String(value).split('~');
  return { device, channel: Number(n || 1) };
}
