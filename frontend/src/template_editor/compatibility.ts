// Чистая модель совместимости головного и периферийного устройства, многоканальных позиций
// и правил диалога «Добавить устройство» (перенос proto.js v8.12: стр. 46–58, 97–105, 156,
// 363–365, 376–388, 764). Функции не мутируют входные данные и не знают про DOM, тосты и S.
// Тексты сообщений — дословно из прототипа (эталон заказчика).
import type { Catalog as Catalog, CatalogModel } from './catalog.ts';
import type { Position, PositionChannel, PositionLike, Template } from '../types/domain.ts';
import {
  model,
  defaults,
  categoryOf,
  isHead,
  typeName,
  typeMeta,
  positionTypeForModel,
  protocolName,
} from './catalog.ts';

export const MESSAGES = Object.freeze({
  headModelFixed: 'Модель головного устройства зафиксирована при создании позиции',
  modelTypeMismatch: 'Модель не соответствует неизменяемому типу позиции',
  protocolNotSupportedByHead: 'Протокол модели не поддерживается головным устройством',
  channelsMismatch:
    'Число каналов должно совпадать. Для другого числа каналов создайте новое устройство',
  lostSettings: (names: string[]) =>
    'Новая модель не поддерживает настройки: ' + names.join(', ') + '. Значения сброшены',
  reassignForbidden:
    'Переназначение запрещено: головное устройство не поддерживает протокол модели',
  parentChangedCheckScenarios:
    'Головное устройство изменено. Проверьте связанные локальные сценарии до публикации.',
  dialogProtocolNotSupported: 'Протокол не поддерживается',
  dialogModelNotForHead: 'Модель не подходит головному устройству',
  checkModelRoomHead: 'Проверьте модель, комнату и головное устройство',
  channelsNamesRooms: 'Укажите разные названия и комнаты логических устройств',
  added: (code: string) => 'Добавлена позиция ' + code,
  chooseModelFirst:
    'Выберите модель — затем укажите название и комнату для каждого логического устройства.',
  addHeadFirst: 'Сначала добавьте головное устройство.',
  noHead: 'Нет головного устройства',
  chooseModel: 'Выберите модель',
});

const lc = (s: unknown) => String(s).trim().toLocaleLowerCase();
const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));

/** Логическое устройство шаблона (endpoint): позиция или её канал с исходным прибором. */
export type Endpoint = Position & { key: string; physical: Position; index: number };

/** Позиция многоканального прибора после ensureChannels. */
export type ChanneledPosition = Position & { channels: PositionChannel[] };

/** Название комнаты (roomName): неизвестная комната показывается как «Без комнаты». */
export function roomName(t: Template | null | undefined, id: string | undefined) {
  return t?.rooms?.find((r) => r.id === id)?.name || 'Без комнаты';
}

// ---------- Многоканальные приборы ----------

export function physicalChannels(cat: Catalog, p: PositionLike | null | undefined) {
  return model(cat, p?.model)?.channels || 1;
}
export function channelLabel(cat: Catalog, p: PositionLike | null | undefined, n: number) {
  return model(cat, p?.model)?.logicalDevices?.[n - 1]?.label || n + '-й канал';
}
export const channelKey = (p: PositionLike, n: number) => p.code + '~' + n;

/**
 * Каналы многоканального прибора по числу logicalDevices модели (ensureChannels).
 * Возвращает новую позицию; одноканальная возвращается без изменений.
 */
export function ensureChannels<P extends PositionLike>(cat: Catalog, p: P): P {
  const n = physicalChannels(cat, p);
  if (n < 2) return p;
  const params = model(cat, p.model)?.params || [];
  const old = Array.isArray(p.channels) ? p.channels : [];
  const channels = Array.from({ length: n }, (_, i) => {
    const x: Partial<PositionChannel> = old.find((c) => Number(c.index) === i + 1) || old[i] || {};
    const label = channelLabel(cat, p, i + 1);
    return {
      id: channelKey(p, i + 1),
      index: i + 1,
      name: String(x.name || (i === 0 ? p.name : p.name + ' · ' + label.toLowerCase())),
      room: String(x.room || p.room || 'r0'),
      settings: Object.fromEntries(
        params.map((q) => [q.key, x.settings?.[q.key] ?? p.params?.[q.key] ?? q.value]),
      ),
      apply: Object.fromEntries(params.filter((q) => x.apply?.[q.key]).map((q) => [q.key, true])),
    };
  });
  return { ...p, channels };
}

/** Логическое устройство по коду 'S1' или ключу 'S1~2' (endpoint). */
export function endpoint(
  cat: Catalog,
  t: Template | null | undefined,
  code: string,
  n = 1,
): Endpoint | null {
  const [base, idx] = String(code).split('~');
  const raw = t?.positions?.find((p) => p.code === base);
  if (!raw) return null;
  if (physicalChannels(cat, raw) < 2) return { ...raw, key: raw.code, physical: raw, index: 1 };
  const p = ensureChannels(cat, raw) as ChanneledPosition;
  const index = Number(idx || n);
  const ch = p.channels.find((c) => c.index === index) || p.channels[0];
  return { ...p, ...ch, code: p.code, key: ch.id as string, physical: p, index: ch.index };
}

/** Плоский список логических устройств шаблона (logicalPositions). */
export function logicalPositions(cat: Catalog, t: Template | null | undefined): Endpoint[] {
  return (t?.positions || []).flatMap((p) =>
    physicalChannels(cat, p) > 1
      ? (ensureChannels(cat, p) as ChanneledPosition).channels.map(
          (c) => endpoint(cat, t, p.code, c.index) as Endpoint,
        )
      : [endpoint(cat, t, p.code) as Endpoint],
  );
}

/** «2-к выключатель (левая)» (channelShort). */
export function channelShort(cat: Catalog, p: PositionLike, n: number) {
  const m = model(cat, p?.model);
  const ld = m?.logicalDevices?.[n - 1];
  return (
    (m?.channels || 1) +
    '-к ' +
    (typeMeta(cat, p)?.shortName || 'устройство') +
    ' (' +
    (ld?.short || 'канал ' + n) +
    ')'
  );
}

/** Название канала по шаблону типа: «Свет — левая клавиша» (logicalDefaultName). */
export function logicalDefaultName(cat: Catalog, p: PositionLike, n: number) {
  const ld = model(cat, p?.model)?.logicalDevices?.[n - 1];
  return (typeMeta(cat, p)?.logicalNameTemplate || 'Устройство — {label}').replace(
    '{label}',
    (ld?.label || 'канал ' + n).toLowerCase(),
  );
}

/** Уникальное в шаблоне имя: к совпадающему добавляется « 2», « 3»… (uniqueLogicalName). */
export function uniqueLogicalName(
  cat: Catalog,
  t: Template,
  base: string,
  taken: Set<string> = new Set(),
) {
  const names = new Set([...logicalPositions(cat, t).map((ep) => lc(ep.name)), ...taken]);
  let name = base;
  let i = 2;
  while (names.has(name.toLocaleLowerCase())) name = base + ' ' + i++;
  return name;
}

export function channelDescription(cat: Catalog, p: PositionLike, n: number) {
  return channelShort(cat, p, n) + (p.parent ? ' · ' + p.parent : '');
}

/** Подпись под названием в дереве и карточке (deviceDescriptor). */
export function deviceDescriptor(cat: Catalog, ep: Endpoint | Position) {
  if (isHead(cat, ep)) return 'Головное устройство';
  const phys = ('physical' in ep && ep.physical) || ep;
  if (physicalChannels(cat, phys) > 1) return channelDescription(cat, phys, (ep as Endpoint).index);
  return typeName(cat, ep) + (ep.parent ? ' · ' + ep.parent : '');
}

// ---------- Совместимость головного и периферийного устройства ----------

/** Головное поддерживает протокол модели устройства (supportsModel). */
export function supportsModel(
  hm: CatalogModel | null | undefined,
  dm: CatalogModel | null | undefined,
) {
  return !!(hm?.cat === 'head' && dm?.protocol && hm.supports!.includes(dm.protocol));
}

export function headsOf(cat: Catalog, t: Template | null | undefined) {
  return (t?.positions || []).filter((p) => isHead(cat, p));
}
export function chosenHead(cat: Catalog, t: Template, p: PositionLike) {
  return headsOf(cat, t).find((h) => h.code === p.parent);
}

/**
 * Модели для типа позиции (availableModels): только разрешённые (снятая — лишь если это
 * текущая модель keep), для неголовных — совместимые с головным parent.
 */
export function availableModels(
  cat: Catalog,
  type: string | undefined,
  parent: string | null | undefined,
  t: Template,
  keep?: string,
): CatalogModel[] {
  const kind = cat.positionTypes[type as string];
  if (!kind) return [];
  const ok = (m: CatalogModel) => !m.disabled || m.id === keep;
  if (kind.category === 'head')
    return cat.models.filter((m) => ok(m) && positionTypeForModel(m) === type);
  const h = headsOf(cat, t).find((x) => x.code === parent);
  return cat.models.filter(
    (m) => ok(m) && positionTypeForModel(m) === type && supportsModel(model(cat, h?.model), m),
  );
}

/** Подпись опции модели: «{name} · Zigbee» (modelOptions). */
export function modelOptionLabel(m: CatalogModel) {
  return m.name + (m.protocol ? ' · ' + protocolName(m.protocol) : '');
}

/** Модели селекта «Модель» в карточке устройства: тот же тип, голова, то же число каналов. */
export function editorModelChoices(cat: Catalog, t: Template, p: Position) {
  const n = physicalChannels(cat, p);
  return availableModels(cat, p.type, p.parent, t, p.model)
    .filter((m) => m.channels === n)
    .map((m) => ({ value: m.id, label: modelOptionLabel(m) }));
}

export function headSelectionAllowed(
  cat: Catalog,
  t: Template,
  p: PositionLike,
  code: string | null | undefined,
) {
  const h = headsOf(cat, t).find((x) => x.code === code);
  return !!(h && supportsModel(model(cat, h.model), model(cat, p.model)));
}

/** Опции «Головное устройство» (headOptions): несовместимые — disabled с пояснением. */
export function headChoices(cat: Catalog, t: Template, p: PositionLike) {
  const dm = model(cat, p.model);
  return headsOf(cat, t).map((h) => {
    const hm = model(cat, h.model);
    const ok = !dm || supportsModel(hm, dm);
    return {
      value: h.code,
      label:
        h.code +
        ' · ' +
        hm!.name +
        ' · ' +
        roomName(t, h.room) +
        (ok ? '' : ' — не поддерживает ' + protocolName(dm!.protocol as string)),
      disabled: !ok,
    };
  });
}

/**
 * Поле «Головное устройство» карточки (physicalBlockHTML): при >1 головных — select,
 * иначе readonly-текст «H1 · {модель}» / «Нет головного устройства».
 */
export function headField(cat: Catalog, t: Template, p: Position) {
  if (isHead(cat, p)) return { kind: 'none' };
  const heads = headsOf(cat, t);
  if (heads.length > 1) return { kind: 'select', value: p.parent, options: headChoices(cat, t, p) };
  return {
    kind: 'readonly',
    text: heads[0] ? heads[0].code + ' · ' + model(cat, heads[0].model)!.name : MESSAGES.noHead,
  };
}

/** Настройки, которых нет у новой модели, удаляются; новые получают умолчания (reconcileSettings). */
export function reconcileSettings(cat: Catalog, p: Position) {
  const next = clone(p);
  const keys = (model(cat, next.model)?.params || []).map((q) => q.key);
  const lost: string[] = [];
  const drop = (o: Record<string, unknown> | undefined) => {
    for (const k of Object.keys(o || {}))
      if (!keys.includes(k)) {
        if (!lost.includes(k)) lost.push(k);
        delete o![k];
      }
  };
  if (physicalChannels(cat, next) > 1) {
    for (const ch of next.channels || []) {
      drop(ch.settings);
      drop(ch.apply);
    }
  } else {
    drop(next.params);
    drop(next.apply);
    next.params = next.params || {};
    for (const q of model(cat, next.model)?.params || [])
      if (next.params[q.key] === undefined) next.params[q.key] = q.value;
  }
  return { position: next, lost: lost.map((k) => cat.settingDefs.get(k)?.name || k) };
}

/**
 * Смена модели существующей позиции (changeDeviceModel).
 * → { ok:false, message } | { ok:true, position, lost[], message? }
 */
export function planModelChange(cat: Catalog, t: Template, p: Position, modelId: string) {
  if (isHead(cat, p)) return { ok: false as const, message: MESSAGES.headModelFixed };
  const m = model(cat, modelId);
  if (!m || positionTypeForModel(m) !== p.type)
    return { ok: false as const, message: MESSAGES.modelTypeMismatch };
  if (!supportsModel(model(cat, chosenHead(cat, t, p)?.model), m))
    return { ok: false as const, message: MESSAGES.protocolNotSupportedByHead };
  if (m.channels !== physicalChannels(cat, p))
    return { ok: false as const, message: MESSAGES.channelsMismatch };
  const { position, lost } = reconcileSettings(cat, { ...p, model: modelId });
  const result = physicalChannels(cat, position) > 1 ? ensureChannels(cat, position) : position;
  return {
    ok: true as const,
    position: result,
    lost,
    message: lost.length ? MESSAGES.lostSettings(lost) : undefined,
  };
}

/**
 * Смена головного устройства (changeDeviceParent).
 * Для головной позиции и при ≤1 головном — без изменений (noop), как в прототипе.
 * Подсказку про сценарии вызывающий показывает по результату validateTemplate (область scenarios).
 */
export function planParentChange(cat: Catalog, t: Template, p: Position, code: string) {
  if (isHead(cat, p) || headsOf(cat, t).length <= 1)
    return { ok: true as const, noop: true, position: p };
  if (!headSelectionAllowed(cat, t, p, code))
    return { ok: false as const, message: MESSAGES.reassignForbidden };
  return { ok: true as const, position: { ...p, parent: code } };
}

// ---------- Коды маркировки ----------

/**
 * Следующий код префикса (nextCode): max(codeSeq, реестр семьи, коды всех версий семьи,
 * коды буфера) + 1. Удалённые коды не переиспользуются.
 * @param {object} familyCodes — { ledgerCodes: string[], versionCodes: string[] }
 */
export function nextCode(
  cat: Catalog,
  t: Template,
  typeKey: string,
  familyCodes: { ledgerCodes?: string[]; versionCodes?: string[] } = {},
) {
  const pre = cat.positionTypes[typeKey].prefix;
  const re = new RegExp('^' + pre + '(\\d+)$');
  const num = (c: string) => +(String(c).match(re)?.[1] || 0);
  const all = [
    ...(familyCodes.ledgerCodes || []),
    ...(familyCodes.versionCodes || []),
    ...(t.positions || []).map((p) => p.code),
  ];
  return pre + (Math.max(t.codeSeq?.[pre] || 0, ...all.map(num), 0) + 1);
}

// ---------- Диалог «Добавить устройство» ----------

/** Тип по умолчанию: «Выключатель», если есть головное, иначе первая колонка. */
export function initialAddType(cat: Catalog, t: Template) {
  return headsOf(cat, t).length ? 'S' : 'head-speaker';
}

/**
 * Состояние диалога после выбора типа/головы/модели (updateNewType, changeNewParent,
 * changeNewModel, renderNewChannels, updateNewParentField). Порядок полей — как в прототипе:
 * модель → инфо → логические устройства → головное устройство.
 * @param {{type:string, parent?:string, model?:string}} input
 */
export function addDialogState(
  cat: Catalog,
  t: Template,
  input: { type: string; parent?: string; model?: string },
) {
  const def = cat.positionTypes[input.type];
  const heads = headsOf(cat, t);
  if (!def) return { kind: 'unknown', model: '', models: [], primaryDisabled: true };
  if (def.category === 'head')
    return { kind: 'head', model: def.model, parent: '', primaryDisabled: false };
  const parent = input.parent ?? heads[0]?.code ?? '';
  const models = availableModels(cat, input.type, parent, t);
  const chosen =
    models.find((m) => m.id === input.model) || (models.length === 1 ? models[0] : null);
  const m = chosen ? model(cat, chosen.id) : null;
  const parentFieldState:
    | { kind: 'message'; text: string }
    | { kind: 'hidden' }
    | { kind: 'select'; value: string; options: ReturnType<typeof headChoices> } = !heads.length
    ? { kind: 'message', text: MESSAGES.addHeadFirst }
    : heads.length === 1
      ? { kind: 'hidden' }
      : {
          kind: 'select',
          value: parent,
          options: headChoices(cat, t, { type: input.type, model: m?.id || '', parent }),
        };
  const state = {
    kind: 'device',
    parent,
    models: models.map((x) => ({ value: x.id, label: modelOptionLabel(x) })),
    placeholder: chosen ? null : MESSAGES.chooseModel,
    model: m?.id || '',
    modelInfo: m ? modelInfo(m) : '',
    parentField: parentFieldState,
    channels: [] as Array<{ index: number; title: string | null; name: string; room: string }>,
    logicalHint: m ? null : MESSAGES.chooseModelFirst,
    primaryDisabled: !m || !heads.length,
  };
  if (m) {
    const p = { model: m.id, type: input.type };
    const taken = new Set<string>();
    state.channels = Array.from({ length: m.channels }, (_, i) => {
      const k = i + 1;
      const base = m.channels > 1 ? logicalDefaultName(cat, p, k) : def.name;
      const name = uniqueLogicalName(cat, t, base, taken);
      taken.add(name.toLocaleLowerCase());
      return {
        index: k,
        title: m.channels > 1 ? channelLabel(cat, p, k) : null,
        name,
        room: 'r0',
      };
    });
  }
  return state;
}

/** Строка о модели в диалоге (updateNewModelHelp). */
export function modelInfo(m: CatalogModel) {
  return (
    (m.article ? 'Артикул ' + m.article + ' · ' : '') +
    protocolName(m.protocol as string) +
    ' · логических устройств: ' +
    m.channels +
    (m.channels > 1 ? ' (' + m.logicalDevices.map((x) => x.label).join(', ') + ')' : '') +
    (m.params.length
      ? ' · настройки: ' + m.params.map((q) => q.name).join(', ')
      : ' · индивидуальных настроек нет')
  );
}

/** Проверка смены головы в диалоге (changeNewParentBase). */
export function checkDialogParent(
  cat: Catalog,
  t: Template,
  { type, model: modelId }: { type?: string; model?: string },
  code: string,
) {
  if (modelId && !headSelectionAllowed(cat, t, { type, model: modelId }, code))
    return { ok: false as const, message: MESSAGES.dialogProtocolNotSupported };
  return { ok: true as const };
}

/** Проверка выбранной модели в диалоге (changeNewModelBase): при ошибке модель сбрасывается. */
export function checkDialogModel(
  cat: Catalog,
  t: Template,
  { type, model: modelId, parent }: { type?: string; model?: string; parent?: string },
) {
  const p = { type, model: modelId, parent };
  if (modelId && categoryOf(cat, p) !== 'head' && !headSelectionAllowed(cat, t, p, parent))
    return { ok: false as const, message: MESSAGES.dialogModelNotForHead, resetModel: true };
  return { ok: true as const };
}

/**
 * Сборка новой позиции (commitPositionV64) без выдачи кода: сначала проверка, затем
 * вызывающий резервирует код на сервере и вызывает materializePosition.
 * @param {{type, model?, parent?, name?, room?, channels?:[{name, room}]}} input
 * → { ok:false, message } | { ok:true, draftPosition } (без code/positionId)
 */
export interface NewPositionInput {
  type: string;
  model?: string;
  parent?: string;
  name?: string;
  room?: string;
  channels?: Array<{ name?: string; room?: string }>;
}

export function validateNewPosition(cat: Catalog, t: Template, input: NewPositionInput) {
  const def = cat.positionTypes[input.type];
  if (!def) return { ok: false as const, message: MESSAGES.checkModelRoomHead };
  const head = def.category === 'head';
  const m = model(cat, head ? def.model : input.model);
  const room = head || !input.channels?.length ? input.room || '' : input.channels[0]?.room || '';
  const parent = head ? '' : input.parent || '';
  const hasRoom = (id: string) => (t.rooms || []).some((r) => r.id === id);
  if (
    !m ||
    positionTypeForModel(m) !== input.type ||
    !hasRoom(room) ||
    (!head && !headSelectionAllowed(cat, t, { type: input.type, model: m.id, parent }, parent))
  )
    return { ok: false as const, message: MESSAGES.checkModelRoomHead };
  const p: PositionLike & { name: string; room: string } = {
    type: input.type,
    name: head ? m.name : String(input.name || '').trim() || def.name,
    room,
    model: m.id,
    parent,
    params: defaults(cat, m.id),
    apply: {},
  };
  if (m.channels > 1) {
    const chans = (input.channels || []).slice(0, m.channels);
    const named = Array.from({ length: m.channels }, (_, i) => ({
      index: i + 1,
      name: String(chans[i]?.name || '').trim(),
      room: chans[i]?.room || '',
    }));
    if (
      named.some((c) => !c.name || !hasRoom(c.room)) ||
      new Set(named.map((c) => c.name.toLocaleLowerCase())).size !== named.length
    )
      return { ok: false as const, message: MESSAGES.channelsNamesRooms };
    p.channels = named;
    p.name = named[0].name;
    p.room = named[0].room;
  }
  return { ok: true as const, draftPosition: p };
}

/** Присвоить выданный код: id каналов '{code}~{n}', codeSeq обновляется. */
export function materializePosition(
  cat: Catalog,
  t: Template,
  draftPosition: PositionLike,
  code: string,
  positionId: string,
) {
  const def = cat.positionTypes[draftPosition.type as string];
  const p = { ...clone(draftPosition), code, positionId } as Position;
  if (p.channels) p.channels = p.channels.map((c) => ({ id: channelKey(p, c.index), ...c }));
  const position = physicalChannels(cat, p) > 1 ? ensureChannels(cat, p) : p;
  const template = {
    ...t,
    positions: [...(t.positions || []), position],
    codeSeq: { ...(t.codeSeq || {}), [def.prefix]: +code.slice(def.prefix.length) },
  };
  const selected = physicalChannels(cat, position) > 1 ? channelKey(position, 1) : code;
  return { template, position, selected, message: MESSAGES.added(code) };
}

/** Ошибки совместимости по всему шаблону (часть validateTemplate, стр. 315). */
export function compatibilityIssues(cat: Catalog, t: Template) {
  const issues: string[] = [];
  for (const p of t.positions || []) {
    const m = model(cat, p.model);
    if (!cat.positionTypes[p.type] || positionTypeForModel(m) !== p.type)
      issues.push('Модель не соответствует типу позиции: ' + p.code);
    if (isHead(cat, p) && p.parent) issues.push('У головного устройства не должно быть родителя');
    if (isHead(cat, p) && p.name !== m?.name)
      issues.push('Название головного устройства должно совпадать с моделью: ' + p.code);
    if (!isHead(cat, p) && !headSelectionAllowed(cat, t, p, p.parent))
      issues.push('Не найдено совместимое головное устройство: ' + p.code);
  }
  return [...new Set(issues)];
}
