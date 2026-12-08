// Упаковка и пломба комплекта (UC-10, шаг «Упаковка»).
// Эталон LK v8.12: flowPackingPanelV77, flowSetCheck (ветка i===4), packPhotoWindow,
// packPhotoUpload, packPhotoCascade, packingSignature, packingReady, packingSync,
// packingLayoutSync, flowBlockersV64 (i===4) + flowBlockers, flowAutoComplete.
// Пломбирование (завершение этапа) возможно только при пустом списке блокеров.

import { conflict, invalid } from './errors.mjs';

export const PACK_REQUIRED = Object.freeze(['pack0', 'pack1', 'pack3']);
export const PACK_KEYS = Object.freeze(['pack0', 'pack1', 'pack3', 'sealreceived', 'sealglue']);
export const PHOTO_MAX_BYTES = 25 * 1024 * 1024;
export const PHOTO_TOLERANCE_MS = 2 * 60 * 1000;
export const PHOTO_MAX_AGE_MS = 12 * 3600 * 1000;

export const STEP_TITLES = Object.freeze({
  prep: 'Подготовка',
  heads: 'Головные устройства',
  devices: 'Устройства',
  tests: 'Проверка комплекта',
});

export const LABELS = Object.freeze({
  pack0: 'Комплект перенесён в коробку, на стенде ничего не осталось',
  pack1: 'Схема, состав и инструкции для этой квартиры вложены',
  pack3: 'Коробка закрыта и готова к опломбированию',
  sealreceived: 'Пломба распечатана, адрес и код читаются',
  sealglue: 'Пломба физически наклеена на коробку',
});

export const MESSAGES = Object.freeze({
  NOT_IMAGE: 'Выберите файл изображения',
  FILE_TOO_LARGE: 'Файл больше 25 МБ',
  PHOTO_FUTURE: 'Дата файла в будущем — проверьте время на устройстве',
  PHOTO_TOO_OLD: 'Файл слишком старый. Сделайте фото сейчас.',
  STATE_CHANGED: 'Состояние упаковки изменилось — повторите загрузку',
  PHOTOS_DEVICES_REQUIRED: 'Сначала сделайте фото каждого устройства',
  PHOTO_BOX_REQUIRED: 'Сначала сделайте фото открытой коробки с устройствами и документом',
  DOCUMENT_REQUIRED: 'Сформируйте PDF для этой квартиры',
  SEAL_PDF_REQUIRED: 'Скачайте PDF пломбы и распечатайте её',
  SEAL_RECEIVED_REQUIRED: 'Подтвердите, что пломба напечатана и читается',
  STEP_NOT_ACTIVE: 'Этап упаковки сейчас недоступен',
  SEAL_BLOCKED: 'Пломбирование недоступно: выполните все пункты этапа',
  UNKNOWN_CHECK: 'Неизвестный пункт упаковки',
});

export const AUDIT = Object.freeze({
  confirmed: 'Подтверждён результат',
  unconfirmed: 'Подтверждение снято',
  photo: 'Загружено фото упаковки',
  document: 'Сформирован PDF квартиры',
  sealPdf: 'Скачан PDF пломбы',
  stepDone: 'Этап завершён автоматически: Упаковка',
});

export const emptyPacking = () => ({
  checks: {},
  photos: { devices: {}, box: null, sealed: null },
  artifacts: { signature: null },
  done: null,
});

const clone = (value) => structuredClone(value);
const stamp = (ctx) => ({ by: ctx.actor, at: ctx.now });
const ms = (iso) => (iso ? Date.parse(iso) : NaN);

const SIGNATURE_DROP = [
  'name',
  'reason',
  'publishedBy',
  'publishedAt',
  'changeReport',
  'baseSnapshot',
  'pins',
  'image',
  'pinSize',
  'rev',
  'layoutAt',
  'layoutBehind',
  'revision',
  // R4: атрибуция и пометки размещения без изменения состава (согласовано с template_editor).
  'publishedByName',
  'publishedByEmail',
  'demoAttributionSeeded',
  'layoutNote',
  'layoutPending',
];
const SIGNATURE_DROP_PREFIX = /^(?:createdBy|updatedBy)/;

/**
 * Подпись состава упаковки (packingSignature). Меняется при изменении конфигурации
 * (кроме описательных полей и плана), привязок, S/N, сборщика, номера/этажа/секции,
 * лишних устройств, имени или адреса объекта.
 */
export function packingSignature({
  configuration,
  bound,
  physicalIdentities,
  worker,
  number,
  floor,
  section,
  extra,
  objectName,
  objectAddress,
}) {
  const t = configuration ? clone(configuration) : configuration;
  if (t) {
    for (const k of SIGNATURE_DROP) delete t[k];
    for (const k of Object.keys(t)) if (SIGNATURE_DROP_PREFIX.test(k)) delete t[k];
  }
  return JSON.stringify([
    t,
    bound || {},
    physicalIdentities || {},
    worker,
    number,
    floor,
    section,
    extra,
    objectName,
    objectAddress,
  ]);
}

/** Ключ редакции размещения: шаблон|ревизия плана (layoutKey). */
export const layoutKey = (templateId, rev) => (templateId || '') + '|' + (rev || 0);

/** Артефакт актуален: есть, подпись совпадает, документ — ещё и по редакции размещения. */
export function artifactReady(p, kind, gate) {
  const r = p.artifacts?.[kind];
  return (
    Boolean(r) &&
    p.artifacts.signature === gate.signature &&
    (kind !== 'document' || r.layoutKey === gate.layoutKey)
  );
}

export function photosDone(p, kind, positions) {
  if (kind === 'devices') return positions.every((pos) => Boolean(p.photos.devices[pos.code]));
  return Boolean(p.photos[kind]);
}

function photoSince(p, keys) {
  const times = keys
    .map((k) => p.checks[k]?.at)
    .filter(Boolean)
    .map(ms);
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

/** Окно загрузки фото (packPhotoWindow) с дословными пояснениями. */
export function photoWindow(p, kind, gate) {
  const c = p.checks;
  const live = Boolean(gate.active) && !gate.sealed;
  if (kind === 'devices') {
    return {
      open: live && !c.pack0,
      since: gate.testsDoneAt || null,
      why: c.pack0
        ? 'Фото зафиксированы переносом в коробку. Чтобы заменить, снимите отметку «Комплект перенесён в коробку» (фото коробки придётся сделать заново).'
        : 'Фото станет доступно, когда этап упаковки активен.',
    };
  }
  if (kind === 'box') {
    return {
      open: live && Boolean(c.pack0) && Boolean(c.pack1) && !c.pack3,
      since: photoSince(p, ['pack0', 'pack1']),
      why: c.pack3
        ? 'Коробка закрыта — фото зафиксировано. Чтобы переснять, снимите отметку «Коробка закрыта».'
        : 'Сначала подтвердите перенос приборов и вложение документа — затем сфотографируйте открытую коробку.',
    };
  }
  return {
    open: live && Boolean(c.sealglue),
    since: photoSince(p, ['sealglue']),
    why: 'Сначала подтвердите, что пломба наклеена, — затем сфотографируйте закрытую коробку с пломбой.',
  };
}

/** Проверка файла фото по правилам packPhotoUpload. file: { type, size, takenAt(ISO|ms) }. */
export function validatePhoto(file, window, nowIso) {
  if (!window.open) throw conflict('PHOTO_WINDOW_CLOSED', window.why);
  if (!/^image\//.test(file?.type || '')) throw invalid('NOT_IMAGE', MESSAGES.NOT_IMAGE);
  if (!(file.size <= PHOTO_MAX_BYTES)) throw invalid('FILE_TOO_LARGE', MESSAGES.FILE_TOO_LARGE);
  const now = ms(nowIso);
  const taken = typeof file.takenAt === 'number' ? file.takenAt : ms(file.takenAt) || now;
  if (taken > now + PHOTO_TOLERANCE_MS) throw invalid('PHOTO_FUTURE', MESSAGES.PHOTO_FUTURE);
  if (now - taken > PHOTO_MAX_AGE_MS) throw invalid('PHOTO_TOO_OLD', MESSAGES.PHOTO_TOO_OLD);
  if (window.since && taken < ms(window.since) - PHOTO_TOLERANCE_MS) {
    const hhmmss = new Date(window.since).toLocaleTimeString('ru-RU', {
      timeZone: 'Europe/Moscow',
    });
    throw conflict(
      'PHOTO_BEFORE_PREVIOUS_STAGE',
      'Фото сделано раньше, чем подтверждён предыдущий этап (' +
        hhmmss +
        '). Сделайте новое фото сейчас.',
    );
  }
  return new Date(taken).toISOString();
}

const PHOTO_DETAIL = { box: 'открытая коробка', sealed: 'коробка с пломбой' };

/** Загрузка фото. Бинарь хранит вызывающая сторона (не localStorage), здесь — метаданные и ссылка. */
export function uploadPhoto(input, kind, code, file, gate, ctx) {
  if (kind === 'devices' && !gate.positions.some((p) => p.code === code)) {
    throw invalid('UNKNOWN_POSITION', 'Позиция не найдена');
  }
  const takenAt = validatePhoto(file, photoWindow(input, kind, gate), ctx.now);
  const p = clone(input);
  const item = {
    name: file.name || '',
    size: file.size,
    type: file.type,
    takenAt,
    uploadedAt: ctx.now,
    by: ctx.actor,
    ref: file.ref || null,
  };
  if (kind === 'devices') p.photos.devices[code] = item;
  else p.photos[kind] = item;
  return {
    packing: p,
    record: {
      key: 'photo-' + kind + (code ? '-' + code : ''),
      text: AUDIT.photo,
      detail: kind === 'devices' ? 'устройство ' + code : PHOTO_DETAIL[kind],
      ...stamp(ctx),
    },
  };
}

/** Доступность чекбоксов упаковки (flowPackingPanelV77): одинаково для отметки и снятия. */
export function packingEnabled(p, gate) {
  const live = Boolean(gate.active) && !gate.sealed;
  const c = p.checks;
  return {
    pack0: live && photosDone(p, 'devices', gate.positions),
    pack1: live && artifactReady(p, 'document', gate),
    pack3: live && photosDone(p, 'box', gate.positions),
    sealreceived:
      live &&
      artifactReady(p, 'seal', gate) &&
      artifactReady(p, 'sealPdf', gate) &&
      PACK_REQUIRED.every((k) => c[k]),
    sealglue: live && Boolean(c.sealreceived) && !gate.versionSealBlock,
  };
}

/** Каскад снятия отметок (packPhotoCascade). */
function cascade(p, key) {
  const drop = (...keys) => keys.forEach((k) => delete p.checks[k]);
  if (key === 'pack0' || key === 'pack1') {
    p.photos.box = null;
    p.photos.sealed = null;
    drop('pack3', 'sealreceived', 'sealglue');
  } else if (key === 'pack3') {
    p.photos.sealed = null;
    drop('sealglue');
  } else if (key === 'sealreceived' || key === 'sealglue') {
    p.photos.sealed = null;
  }
}

/** Отметка пункта упаковки (flowSetCheck, этап 4). */
export function setPackingCheck(input, key, value, gate, ctx) {
  if (!PACK_KEYS.includes(key)) throw invalid('UNKNOWN_CHECK', MESSAGES.UNKNOWN_CHECK);
  if (value && gate.returnBoxBlock) throw conflict('RETURN_BOX', gate.returnBoxBlock);
  if (value && key === 'sealglue' && gate.versionSealBlock)
    throw conflict('VERSION_SEAL_BLOCK', gate.versionSealBlock);
  if (!gate.active || gate.sealed) throw conflict('STEP_NOT_ACTIVE', MESSAGES.STEP_NOT_ACTIVE);
  const c = input.checks;
  if (value) {
    if (key === 'pack0' && !photosDone(input, 'devices', gate.positions)) {
      throw conflict('PHOTOS_DEVICES_REQUIRED', MESSAGES.PHOTOS_DEVICES_REQUIRED);
    }
    if (key === 'pack3' && !photosDone(input, 'box', gate.positions)) {
      throw conflict('PHOTO_BOX_REQUIRED', MESSAGES.PHOTO_BOX_REQUIRED);
    }
    if (key === 'pack1' && !artifactReady(input, 'document', gate)) {
      throw conflict('DOCUMENT_REQUIRED', MESSAGES.DOCUMENT_REQUIRED);
    }
    if (
      key === 'sealreceived' &&
      !(artifactReady(input, 'seal', gate) && artifactReady(input, 'sealPdf', gate))
    ) {
      throw conflict('SEAL_PDF_REQUIRED', MESSAGES.SEAL_PDF_REQUIRED);
    }
    if (key === 'sealreceived' && !PACK_REQUIRED.every((k) => c[k])) {
      throw conflict('PACK_REQUIRED', 'Подтвердите перенос в коробку и вложение документа');
    }
    if (key === 'sealglue' && !c.sealreceived) {
      throw conflict('SEAL_RECEIVED_REQUIRED', MESSAGES.SEAL_RECEIVED_REQUIRED);
    }
  }
  const p = clone(input);
  if (value) p.checks[key] = stamp(ctx);
  else {
    delete p.checks[key];
    if (key === 'sealreceived') delete p.checks.sealglue;
    cascade(p, key);
  }
  return {
    packing: p,
    record: { key, text: value ? AUDIT.confirmed : AUDIT.unconfirmed, detail: key, ...stamp(ctx) },
  };
}

/** «Сформировать PDF» документа квартиры. */
export function recordDocument(input, gate, ctx, kitNumber) {
  if (!gate.active || gate.sealed) throw conflict('STEP_NOT_ACTIVE', MESSAGES.STEP_NOT_ACTIVE);
  const p = clone(input);
  p.artifacts.signature = gate.signature;
  p.artifacts.document = { ...stamp(ctx), layoutKey: gate.layoutKey };
  return {
    packing: p,
    record: { key: 'document', text: AUDIT.document, detail: 'KIT-' + kitNumber, ...stamp(ctx) },
  };
}

/** «Скачать PDF» пломбы: фиксирует изображение пломбы и выгрузку PDF с текущей подписью. */
export function recordSealPdf(input, gate, ctx, kitNumber) {
  if (!gate.active || gate.sealed) throw conflict('STEP_NOT_ACTIVE', MESSAGES.STEP_NOT_ACTIVE);
  const p = clone(input);
  if (p.artifacts.signature !== gate.signature)
    p.artifacts = { signature: gate.signature, document: p.artifacts.document };
  p.artifacts.signature = gate.signature;
  p.artifacts.seal = stamp(ctx);
  p.artifacts.sealPdf = stamp(ctx);
  return {
    packing: p,
    record: { key: 'sealPdf', text: AUDIT.sealPdf, detail: 'KIT-' + kitNumber, ...stamp(ctx) },
  };
}

/**
 * Блокеры этапа «Упаковка» в порядке прототипа (flowBlockersV64 i===4 + flowBlockers).
 * gate: { stepsDone, positionsComplete, extras, finalReady, failuresCount, finalStageBlock,
 *         returnBoxBlock, changeReasons[], serviceWork, signature, layoutKey, positions }.
 */
export function packingBlockers(p, gate) {
  const reasons = [];
  if (gate.validTemplate === false) return ['Назначьте опубликованный шаблон'];
  if (!gate.stepsDone?.tests) reasons.push('Сначала подтвердите шаг «' + STEP_TITLES.tests + '»');
  if (gate.failuresCount)
    reasons.push('Разберите неуспешные проверки и подтвердите повторный результат');
  for (const [key, name] of Object.entries(STEP_TITLES)) {
    if (!gate.stepsDone?.[key]) reasons.push('Не подтверждён этап «' + name + '»');
  }
  if (!gate.positionsComplete || gate.extras)
    reasons.push('Есть незавершённые или изменённые позиции комплекта');
  if (!gate.finalReady) reasons.push('Не завершены итоговые проверки комплекта');
  if (!PACK_REQUIRED.every((k) => p.checks[k]))
    reasons.push('Подтвердите перенос в коробку и вложение документа');
  if (!artifactReady(p, 'document', gate)) reasons.push('Сформируйте PDF для этой квартиры');
  if (!artifactReady(p, 'sealPdf', gate)) reasons.push('Скачайте PDF пломбы и распечатайте её');
  if (!artifactReady(p, 'seal', gate)) reasons.push('Сформируйте изображение пломбы');
  if (!p.checks.sealreceived) reasons.push('Подтвердите, что пломба напечатана и читается');
  if (!p.checks.sealglue) reasons.push('Подтвердите наклеивание пломбы');
  if (!gate.serviceWork) {
    if (!photosDone(p, 'devices', gate.positions))
      reasons.push('Сделайте фото каждого устройства до переноса в коробку');
    if (!photosDone(p, 'box', gate.positions))
      reasons.push('Сделайте фото открытой коробки с устройствами и документом');
    if (!photosDone(p, 'sealed', gate.positions))
      reasons.push('Сделайте фото пломбированной коробки');
  }
  if (gate.finalStageBlock) reasons.push(gate.finalStageBlock);
  if (gate.returnBoxBlock) reasons.push(gate.returnBoxBlock);
  for (const reason of gate.changeReasons || []) reasons.push(reason);
  return reasons;
}

/** Завершение этапа = пломбирование. Запрещено при любом блокере. */
export function completePacking(input, gate, ctx) {
  if (!gate.active || gate.sealed) throw conflict('STEP_NOT_ACTIVE', MESSAGES.STEP_NOT_ACTIVE);
  const blockers = packingBlockers(input, gate);
  if (blockers.length) throw conflict('SEAL_BLOCKED', MESSAGES.SEAL_BLOCKED, { blockers });
  const p = clone(input);
  p.done = stamp(ctx);
  return {
    packing: p,
    sealed: true,
    record: { key: 'step-packing', text: AUDIT.stepDone, detail: '', ...stamp(ctx) },
  };
}

/**
 * Сверка актуальности (packingSync + packingLayoutSync). Вызывать после каждой мутации.
 * До пломбирования: новая подпись сбрасывает все отметки, фото и артефакты;
 * новая редакция размещения — документ, pack1 и зависимые отметки. В сервисной работе не трогает.
 */
export function syncPacking(input, gate) {
  if (gate.serviceWork) return input;
  const p = clone(input);
  if (!gate.sealed && p.artifacts.document && p.artifacts.document.layoutKey !== gate.layoutKey) {
    delete p.artifacts.document;
    delete p.checks.pack1;
    cascade(p, 'pack1');
  }
  if (p.artifacts.signature === gate.signature || gate.sealed) return p;
  return { ...emptyPacking(), artifacts: { signature: gate.signature } };
}

/** Сброс упаковки при повторе итоговых проверок (flowInvalidate от шага 3). */
export function invalidatePacking(input, { serviceWork }) {
  if (serviceWork) return input;
  return { ...emptyPacking(), artifacts: { signature: input.artifacts?.signature ?? null } };
}
