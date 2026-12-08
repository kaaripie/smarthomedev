// Чистая модель совместимости головного и периферийного устройства, многоканальных позиций
// и правил диалога «Добавить устройство» (перенос proto.js v8.12: стр. 46–58, 97–105, 156,
// 363–365, 376–388, 764). Функции не мутируют входные данные и не знают про DOM, тосты и S.
// Тексты сообщений — дословно из прототипа (эталон заказчика).
import {
  model,
  defaults,
  categoryOf,
  isHead,
  typeName,
  typeMeta,
  positionTypeForModel,
  protocolName,
} from './catalog.mjs';

export const MESSAGES = Object.freeze({
  headModelFixed: 'Модель головного устройства зафиксирована при создании позиции',
  modelTypeMismatch: 'Модель не соответствует неизменяемому типу позиции',
  protocolNotSupportedByHead: 'Протокол модели не поддерживается головным устройством',
  channelsMismatch:
    'Число каналов должно совпадать. Для другого числа каналов создайте новое устройство',
  lostSettings: (names) =>
    'Новая модель не поддерживает настройки: ' + names.join(', ') + '. Значения сброшены',
  reassignForbidden:
    'Переназначение запрещено: головное устройство не поддерживает протокол модели',
  parentChangedCheckScenarios:
    'Головное устройство изменено. Проверьте связанные локальные сценарии до публикации.',
  dialogProtocolNotSupported: 'Протокол не поддерживается',
  dialogModelNotForHead: 'Модель не подходит головному устройству',
  checkModelRoomHead: 'Проверьте модель, комнату и головное устройство',
  channelsNamesRooms: 'Укажите разные названия и комнаты логических устройств',
  added: (code) => 'Добавлена позиция ' + code,
  chooseModelFirst:
    'Выберите модель — затем укажите название и комнату для каждого логического устройства.',
  addHeadFirst: 'Сначала добавьте головное устройство.',
  noHead: 'Нет головного устройства',
  chooseModel: 'Выберите модель',
});

const lc = (s) => String(s).trim().toLocaleLowerCase();
const clone = (o) => JSON.parse(JSON.stringify(o));

/** Название комнаты (roomName): неизвестная комната показывается как «Без комнаты». */
export function roomName(t, id) {
  return t?.rooms?.find((r) => r.id === id)?.name || 'Без комнаты';
}

// ---------- Многоканальные приборы ----------

export function physicalChannels(cat, p) {
  return model(cat, p?.model)?.channels || 1;
}
export function channelLabel(cat, p, n) {
  return model(cat, p?.model)?.logicalDevices?.[n - 1]?.label || n + '-й канал';
}
export const channelKey = (p, n) => p.code + '~' + n;

/**
 * Каналы многоканального прибора по числу logicalDevices модели (ensureChannels).
 * Возвращает новую позицию; одноканальная возвращается без изменений.
 */
export function ensureChannels(cat, p) {
  const n = physicalChannels(cat, p);
  if (n < 2) return p;
  const params = model(cat, p.model)?.params || [];
  const old = Array.isArray(p.channels) ? p.channels : [];
  const channels = Array.from({ length: n }, (_, i) => {
    const x = old.find((c) => Number(c.index) === i + 1) || old[i] || {};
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
export function endpoint(cat, t, code, n = 1) {
  const [base, idx] = String(code).split('~');
  const raw = t?.positions?.find((p) => p.code === base);
  if (!raw) return null;
  if (physicalChannels(cat, raw) < 2) return { ...raw, key: raw.code, physical: raw, index: 1 };
  const p = ensureChannels(cat, raw);
  const index = Number(idx || n);
  const ch = p.channels.find((c) => c.index === index) || p.channels[0];
  return { ...p, ...ch, code: p.code, key: ch.id, physical: p, index: ch.index };
}

/** Плоский список логических устройств шаблона (logicalPositions). */
export function logicalPositions(cat, t) {
  return (t?.positions || []).flatMap((p) =>
    physicalChannels(cat, p) > 1
      ? ensureChannels(cat, p).channels.map((c) => endpoint(cat, t, p.code, c.index))
      : [endpoint(cat, t, p.code)],
  );
}

/** «2-к выключатель (левая)» (channelShort). */
export function channelShort(cat, p, n) {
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
export function logicalDefaultName(cat, p, n) {
  const ld = model(cat, p?.model)?.logicalDevices?.[n - 1];
  return (typeMeta(cat, p)?.logicalNameTemplate || 'Устройство — {label}').replace(
    '{label}',
    (ld?.label || 'канал ' + n).toLowerCase(),
  );
}

/** Уникальное в шаблоне имя: к совпадающему добавляется « 2», « 3»… (uniqueLogicalName). */
export function uniqueLogicalName(cat, t, base, taken = new Set()) {
  const names = new Set([...logicalPositions(cat, t).map((ep) => lc(ep.name)), ...taken]);
  let name = base;
  let i = 2;
  while (names.has(name.toLocaleLowerCase())) name = base + ' ' + i++;
  return name;
}

export function channelDescription(cat, p, n) {
  return channelShort(cat, p, n) + (p.parent ? ' · ' + p.parent : '');
}

/** Подпись под названием в дереве и карточке (deviceDescriptor). */
export function deviceDescriptor(cat, ep) {
  if (isHead(cat, ep)) return 'Головное устройство';
  const phys = ep.physical || ep;
  if (physicalChannels(cat, phys) > 1) return channelDescription(cat, phys, ep.index);
  return typeName(cat, ep) + (ep.parent ? ' · ' + ep.parent : '');
}

// ---------- Совместимость головного и периферийного устройства ----------

/** Головное поддерживает протокол модели устройства (supportsModel). */
export function supportsModel(hm, dm) {
  return !!(hm?.cat === 'head' && dm?.protocol && hm.supports.includes(dm.protocol));
}

export function headsOf(cat, t) {
  return (t?.positions || []).filter((p) => isHead(cat, p));
}
export function chosenHead(cat, t, p) {
  return headsOf(cat, t).find((h) => h.code === p.parent);
}

/**
 * Модели для типа позиции (availableModels): только разрешённые (снятая — лишь если это
 * текущая модель keep), для неголовных — совместимые с головным parent.
 */
export function availableModels(cat, type, parent, t, keep) {
  const kind = cat.positionTypes[type];
  if (!kind) return [];
  const ok = (m) => !m.disabled || m.id === keep;
  if (kind.category === 'head')
    return cat.models.filter((m) => ok(m) && positionTypeForModel(m) === type);
  const h = headsOf(cat, t).find((x) => x.code === parent);
  return cat.models.filter(
    (m) => ok(m) && positionTypeForModel(m) === type && supportsModel(model(cat, h?.model), m),
  );
}

/** Подпись опции модели: «{name} · Zigbee» (modelOptions). */
export function modelOptionLabel(m) {
  return m.name + (m.protocol ? ' · ' + protocolName(m.protocol) : '');
}

/** Модели селекта «Модель» в карточке устройства: тот же тип, голова, то же число каналов. */
export function editorModelChoices(cat, t, p) {
  const n = physicalChannels(cat, p);
  return availableModels(cat, p.type, p.parent, t, p.model)
    .filter((m) => m.channels === n)
    .map((m) => ({ value: m.id, label: modelOptionLabel(m) }));
}

export function headSelectionAllowed(cat, t, p, code) {
  const h = headsOf(cat, t).find((x) => x.code === code);
  return !!(h && supportsModel(model(cat, h.model), model(cat, p.model)));
}

/** Опции «Головное устройство» (headOptions): несовместимые — disabled с пояснением. */
export function headChoices(cat, t, p) {
  const dm = model(cat, p.model);
  return headsOf(cat, t).map((h) => {
    const hm = model(cat, h.model);
    const ok = !dm || supportsModel(hm, dm);
    return {
      value: h.code,
      label:
        h.code +
        ' · ' +
        hm.name +
        ' · ' +
        roomName(t, h.room) +
        (ok ? '' : ' — не поддерживает ' + protocolName(dm.protocol)),
      disabled: !ok,
    };
  });
}

/**
 * Поле «Головное устройство» карточки (physicalBlockHTML): при >1 головных — select,
 * иначе readonly-текст «H1 · {модель}» / «Нет головного устройства».
 */
export function headField(cat, t, p) {
  if (isHead(cat, p)) return { kind: 'none' };
  const heads = headsOf(cat, t);
  if (heads.length > 1) return { kind: 'select', value: p.parent, options: headChoices(cat, t, p) };
  return {
    kind: 'readonly',
    text: heads[0] ? heads[0].code + ' · ' + model(cat, heads[0].model).name : MESSAGES.noHead,
  };
}

/** Настройки, которых нет у новой модели, удаляются; новые получают умолчания (reconcileSettings). */
export function reconcileSettings(cat, p) {
  const next = clone(p);
  const keys = (model(cat, next.model)?.params || []).map((q) => q.key);
  const lost = [];
  const drop = (o) => {
    for (const k of Object.keys(o || {}))
      if (!keys.includes(k)) {
        if (!lost.includes(k)) lost.push(k);
        delete o[k];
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
export function planModelChange(cat, t, p, modelId) {
  if (isHead(cat, p)) return { ok: false, message: MESSAGES.headModelFixed };
  const m = model(cat, modelId);
  if (!m || positionTypeForModel(m) !== p.type)
    return { ok: false, message: MESSAGES.modelTypeMismatch };
  if (!supportsModel(model(cat, chosenHead(cat, t, p)?.model), m))
    return { ok: false, message: MESSAGES.protocolNotSupportedByHead };
  if (m.channels !== physicalChannels(cat, p))
    return { ok: false, message: MESSAGES.channelsMismatch };
  const { position, lost } = reconcileSettings(cat, { ...p, model: modelId });
  const result = physicalChannels(cat, position) > 1 ? ensureChannels(cat, position) : position;
  return {
    ok: true,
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
export function planParentChange(cat, t, p, code) {
  if (isHead(cat, p) || headsOf(cat, t).length <= 1) return { ok: true, noop: true, position: p };
  if (!headSelectionAllowed(cat, t, p, code))
    return { ok: false, message: MESSAGES.reassignForbidden };
  return { ok: true, position: { ...p, parent: code } };
}

// ---------- Коды маркировки ----------

/**
 * Следующий код префикса (nextCode): max(codeSeq, реестр семьи, коды всех версий семьи,
 * коды буфера) + 1. Удалённые коды не переиспользуются.
 * @param {object} familyCodes — { ledgerCodes: string[], versionCodes: string[] }
 */
export function nextCode(cat, t, typeKey, familyCodes = {}) {
  const pre = cat.positionTypes[typeKey].prefix;
  const re = new RegExp('^' + pre + '(\\d+)$');
  const num = (c) => +(String(c).match(re)?.[1] || 0);
  const all = [
    ...(familyCodes.ledgerCodes || []),
    ...(familyCodes.versionCodes || []),
    ...(t.positions || []).map((p) => p.code),
  ];
  return pre + (Math.max(t.codeSeq?.[pre] || 0, ...all.map(num), 0) + 1);
}

// ---------- Диалог «Добавить устройство» ----------

/** Тип по умолчанию: «Выключатель», если есть головное, иначе первая колонка. */
export function initialAddType(cat, t) {
  return headsOf(cat, t).length ? 'S' : 'head-speaker';
}

/**
 * Состояние диалога после выбора типа/головы/модели (updateNewType, changeNewParent,
 * changeNewModel, renderNewChannels, updateNewParentField). Порядок полей — как в прототипе:
 * модель → инфо → логические устройства → головное устройство.
 * @param {{type:string, parent?:string, model?:string}} input
 */
export function addDialogState(cat, t, input) {
  const def = cat.positionTypes[input.type];
  const heads = headsOf(cat, t);
  if (!def) return { kind: 'unknown', primaryDisabled: true };
  if (def.category === 'head')
    return { kind: 'head', model: def.model, parent: '', primaryDisabled: false };
  const parent = input.parent ?? heads[0]?.code ?? '';
  const models = availableModels(cat, input.type, parent, t);
  const chosen =
    models.find((m) => m.id === input.model) || (models.length === 1 ? models[0] : null);
  const m = chosen ? model(cat, chosen.id) : null;
  const parentFieldState = !heads.length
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
    channels: [],
    logicalHint: m ? null : MESSAGES.chooseModelFirst,
    primaryDisabled: !m || !heads.length,
  };
  if (m) {
    const p = { model: m.id, type: input.type };
    const taken = new Set();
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
export function modelInfo(m) {
  return (
    (m.article ? 'Артикул ' + m.article + ' · ' : '') +
    protocolName(m.protocol) +
    ' · логических устройств: ' +
    m.channels +
    (m.channels > 1 ? ' (' + m.logicalDevices.map((x) => x.label).join(', ') + ')' : '') +
    (m.params.length
      ? ' · настройки: ' + m.params.map((q) => q.name).join(', ')
      : ' · индивидуальных настроек нет')
  );
}

/** Проверка смены головы в диалоге (changeNewParentBase). */
export function checkDialogParent(cat, t, { type, model: modelId }, code) {
  if (modelId && !headSelectionAllowed(cat, t, { type, model: modelId }, code))
    return { ok: false, message: MESSAGES.dialogProtocolNotSupported };
  return { ok: true };
}

/** Проверка выбранной модели в диалоге (changeNewModelBase): при ошибке модель сбрасывается. */
export function checkDialogModel(cat, t, { type, model: modelId, parent }) {
  const p = { type, model: modelId, parent };
  if (modelId && categoryOf(cat, p) !== 'head' && !headSelectionAllowed(cat, t, p, parent))
    return { ok: false, message: MESSAGES.dialogModelNotForHead, resetModel: true };
  return { ok: true };
}

/**
 * Сборка новой позиции (commitPositionV64) без выдачи кода: сначала проверка, затем
 * вызывающий резервирует код на сервере и вызывает materializePosition.
 * @param {{type, model?, parent?, name?, room?, channels?:[{name, room}]}} input
 * → { ok:false, message } | { ok:true, draftPosition } (без code/positionId)
 */
export function validateNewPosition(cat, t, input) {
  const def = cat.positionTypes[input.type];
  if (!def) return { ok: false, message: MESSAGES.checkModelRoomHead };
  const head = def.category === 'head';
  const m = model(cat, head ? def.model : input.model);
  const room = head || !input.channels?.length ? input.room || '' : input.channels[0]?.room || '';
  const parent = head ? '' : input.parent || '';
  const hasRoom = (id) => (t.rooms || []).some((r) => r.id === id);
  if (
    !m ||
    positionTypeForModel(m) !== input.type ||
    !hasRoom(room) ||
    (!head && !headSelectionAllowed(cat, t, { type: input.type, model: m.id, parent }, parent))
  )
    return { ok: false, message: MESSAGES.checkModelRoomHead };
  const p = {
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
      return { ok: false, message: MESSAGES.channelsNamesRooms };
    p.channels = named;
    p.name = named[0].name;
    p.room = named[0].room;
  }
  return { ok: true, draftPosition: p };
}

/** Присвоить выданный код: id каналов '{code}~{n}', codeSeq обновляется. */
export function materializePosition(cat, t, draftPosition, code, positionId) {
  const def = cat.positionTypes[draftPosition.type];
  const p = { ...clone(draftPosition), code, positionId };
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
export function compatibilityIssues(cat, t) {
  const issues = [];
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
