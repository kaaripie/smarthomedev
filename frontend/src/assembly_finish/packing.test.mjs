import test from 'node:test';
import assert from 'node:assert/strict';
import {
  completePacking,
  emptyPacking,
  packingEnabled,
  invalidatePacking,
  layoutKey,
  packingBlockers,
  packingSignature,
  photoWindow,
  recordDocument,
  recordSealPdf,
  setPackingCheck,
  syncPacking,
  uploadPhoto,
  validatePhoto,
} from './packing.mjs';
import { finalReady } from './final-checks.mjs';
import { kitFixture, passAll } from './test-fixtures.mjs';

const T0 = Date.parse('2026-12-08T10:00:00.000Z');
const at = (sec) => new Date(T0 + sec * 1000).toISOString();
const ctxAt = (sec) => ({ actor: 'tech', now: at(sec) });
const photo = (sec) => ({ type: 'image/jpeg', size: 1000, takenAt: at(sec), name: 'p.jpg' });

const kit = kitFixture();
const signature = packingSignature({
  configuration: { id: 't1', version: 2, positions: kit.positions, name: 'Шаблон', rev: 3 },
  bound: kit.bound,
  worker: 'tech',
  number: '045',
  floor: 4,
  section: 1,
  objectName: 'ЖК',
  objectAddress: 'ул. 1',
});

function gate(overrides = {}) {
  return {
    active: true,
    sealed: false,
    validTemplate: true,
    stepsDone: { prep: true, heads: true, devices: true, tests: true },
    positionsComplete: true,
    extras: 0,
    finalReady: finalReady(kit, passAll(kit)),
    failuresCount: 0,
    finalStageBlock: '',
    returnBoxBlock: '',
    versionSealBlock: '',
    changeReasons: [],
    serviceWork: false,
    signature,
    layoutKey: layoutKey('t1', 3),
    testsDoneAt: at(0),
    positions: kit.positions,
    ...overrides,
  };
}

/** Полный проход упаковки по эталонному порядку. Возвращает состояние до completePacking. */
function packAll(g = gate()) {
  let p = { ...emptyPacking(), artifacts: { signature } };
  let s = 10;
  for (const pos of kit.positions)
    p = uploadPhoto(p, 'devices', pos.code, photo(s), g, ctxAt(s++)).packing;
  p = setPackingCheck(p, 'pack0', true, g, ctxAt(s++)).packing;
  p = recordDocument(p, g, ctxAt(s++), '045').packing;
  p = setPackingCheck(p, 'pack1', true, g, ctxAt(s++)).packing;
  p = uploadPhoto(p, 'box', '', photo(s), g, ctxAt(s++)).packing;
  p = setPackingCheck(p, 'pack3', true, g, ctxAt(s++)).packing;
  p = recordSealPdf(p, g, ctxAt(s++), '045').packing;
  p = setPackingCheck(p, 'sealreceived', true, g, ctxAt(s++)).packing;
  p = setPackingCheck(p, 'sealglue', true, g, ctxAt(s++)).packing;
  p = uploadPhoto(p, 'sealed', '', photo(s), g, ctxAt(s++)).packing;
  return p;
}

test('полный проход: блокеров нет, этап пломбируется', () => {
  const p = packAll();
  assert.deepEqual(packingBlockers(p, gate()), []);
  const out = completePacking(p, gate(), ctxAt(100));
  assert.equal(out.sealed, true);
  assert.equal(out.record.text, 'Этап завершён автоматически: Упаковка');
});

test('пустая упаковка: пломбирование запрещено, полный список блокеров в порядке прототипа', () => {
  const p = { ...emptyPacking(), artifacts: { signature } };
  assert.deepEqual(packingBlockers(p, gate()), [
    'Подтвердите перенос в коробку и вложение документа',
    'Сформируйте PDF для этой квартиры',
    'Скачайте PDF пломбы и распечатайте её',
    'Сформируйте изображение пломбы',
    'Подтвердите, что пломба напечатана и читается',
    'Подтвердите наклеивание пломбы',
    'Сделайте фото каждого устройства до переноса в коробку',
    'Сделайте фото открытой коробки с устройствами и документом',
    'Сделайте фото пломбированной коробки',
  ]);
  assert.throws(
    () => completePacking(p, gate(), ctxAt(1)),
    (e) => e.reason === 'SEAL_BLOCKED' && e.details.blockers.length === 9,
  );
});

const sealForbidden = [
  [
    'итоговые проверки не завершены',
    gate({ finalReady: false }),
    'Не завершены итоговые проверки комплекта',
  ],
  [
    'шаг «Проверка комплекта» не подтверждён',
    gate({ stepsDone: { prep: true, heads: true, devices: true } }),
    'Сначала подтвердите шаг «Проверка комплекта»',
  ],
  [
    'есть провал проверки',
    gate({ failuresCount: 1 }),
    'Разберите неуспешные проверки и подтвердите повторный результат',
  ],
  ['лишнее устройство', gate({ extras: 1 }), 'Есть незавершённые или изменённые позиции комплекта'],
  [
    'решение инженера по версии',
    gate({
      finalStageBlock:
        'Требуется решение инженера по v3 — итоговая проверка комплекта и упаковка недоступны',
    }),
    'Требуется решение инженера по v3 — итоговая проверка комплекта и упаковка недоступны',
  ],
  [
    'нет новой коробки при возврате',
    gate({ returnBoxBlock: 'Подтвердите новую коробку: прежняя коробка и пломба не используются' }),
    'Подтвердите новую коробку: прежняя коробка и пломба не используются',
  ],
  [
    'техническая часть доработок',
    gate({ changeReasons: ['Завершите техническую часть доработок'] }),
    'Завершите техническую часть доработок',
  ],
  ['нет шаблона', gate({ validTemplate: false }), 'Назначьте опубликованный шаблон'],
];
for (const [name, g, reason] of sealForbidden) {
  test('пломбирование запрещено: ' + name, () => {
    const p = packAll();
    assert.ok(packingBlockers(p, g).includes(reason));
    assert.throws(() => completePacking(p, g, ctxAt(100)), { reason: 'SEAL_BLOCKED' });
  });
}

test('пломбирование запрещено, если сменился состав (PDF и пломба устарели)', () => {
  const p = packAll();
  const g = gate({ signature: signature + 'x' });
  assert.ok(packingBlockers(p, g).includes('Сформируйте PDF для этой квартиры'));
  assert.ok(packingBlockers(p, g).includes('Скачайте PDF пломбы и распечатайте её'));
  assert.throws(() => completePacking(p, g, ctxAt(100)), { reason: 'SEAL_BLOCKED' });
  const synced = syncPacking(p, g);
  assert.deepEqual(synced.checks, {});
  assert.deepEqual(synced.photos, { devices: {}, box: null, sealed: null });
});

test('новая редакция размещения снимает документ, вложение и зависимые отметки', () => {
  const p = syncPacking(packAll(), gate({ layoutKey: layoutKey('t1', 4) }));
  assert.equal(p.artifacts.document, undefined);
  assert.equal(p.checks.pack1, undefined);
  assert.equal(p.checks.pack3, undefined);
  assert.equal(p.checks.sealglue, undefined);
  assert.equal(p.photos.box, null);
  assert.ok(p.checks.pack0);
});

test('после пломбирования синхронизация ничего не сбрасывает', () => {
  const p = packAll();
  assert.deepEqual(syncPacking(p, gate({ sealed: true, signature: 'другая' })), p);
});

test('в сервисной работе фото не требуются', () => {
  const g = gate({ serviceWork: true });
  const b = packingBlockers({ ...emptyPacking(), artifacts: { signature } }, g);
  assert.ok(!b.some((x) => x.startsWith('Сделайте фото')));
});

test('порядок отметок: фото и артефакты обязательны', () => {
  const g = gate();
  const p = { ...emptyPacking(), artifacts: { signature } };
  assert.throws(() => setPackingCheck(p, 'pack0', true, g, ctxAt(1)), {
    message: 'Сначала сделайте фото каждого устройства',
  });
  assert.throws(() => setPackingCheck(p, 'pack1', true, g, ctxAt(1)), {
    reason: 'DOCUMENT_REQUIRED',
  });
  assert.throws(() => setPackingCheck(p, 'pack3', true, g, ctxAt(1)), {
    message: 'Сначала сделайте фото открытой коробки с устройствами и документом',
  });
  assert.throws(() => setPackingCheck(p, 'sealreceived', true, g, ctxAt(1)), {
    reason: 'SEAL_PDF_REQUIRED',
  });
  assert.throws(() => setPackingCheck(p, 'sealglue', true, g, ctxAt(1)), {
    reason: 'SEAL_RECEIVED_REQUIRED',
  });
  const printed = {
    ...emptyPacking(),
    artifacts: { signature, seal: { at: 'x' }, sealPdf: { at: 'x' } },
  };
  assert.throws(() => setPackingCheck(printed, 'sealreceived', true, g, ctxAt(1)), {
    reason: 'PACK_REQUIRED',
  });
  assert.equal(packingEnabled(printed, g).sealreceived, false);
  assert.throws(
    () =>
      setPackingCheck(
        packAll(),
        'sealglue',
        true,
        gate({ versionSealBlock: 'Требуется новая коробка' }),
        ctxAt(1),
      ),
    { message: 'Требуется новая коробка' },
  );
  assert.throws(
    () =>
      setPackingCheck(
        p,
        'pack0',
        true,
        gate({
          returnBoxBlock: 'Подтвердите новую коробку: прежняя коробка и пломба не используются',
        }),
        ctxAt(1),
      ),
    { reason: 'RETURN_BOX' },
  );
  assert.throws(() => setPackingCheck(p, 'pack0', true, gate({ active: false }), ctxAt(1)), {
    reason: 'STEP_NOT_ACTIVE',
  });
});

test('каскад: снятие переноса снимает коробку, пломбу и их фото', () => {
  const p = setPackingCheck(packAll(), 'pack0', false, gate(), ctxAt(200)).packing;
  assert.deepEqual(Object.keys(p.checks), ['pack1']);
  assert.equal(p.photos.box, null);
  assert.equal(p.photos.sealed, null);
  assert.equal(Object.keys(p.photos.devices).length, 3);
  const q = setPackingCheck(packAll(), 'sealreceived', false, gate(), ctxAt(200)).packing;
  assert.equal(q.checks.sealglue, undefined);
  assert.equal(q.photos.sealed, null);
});

test('правила фото', () => {
  const open = { open: true, since: at(50) };
  const now = at(100);
  assert.throws(
    () => validatePhoto({ type: 'application/pdf', size: 1, takenAt: at(99) }, open, now),
    { message: 'Выберите файл изображения' },
  );
  assert.throws(
    () =>
      validatePhoto({ type: 'image/png', size: 25 * 1024 * 1024 + 1, takenAt: at(99) }, open, now),
    { message: 'Файл больше 25 МБ' },
  );
  assert.throws(
    () => validatePhoto({ type: 'image/png', size: 1, takenAt: at(100 + 121) }, open, now),
    { message: 'Дата файла в будущем — проверьте время на устройстве' },
  );
  assert.throws(
    () =>
      validatePhoto(
        { type: 'image/png', size: 1, takenAt: at(100 - 12 * 3600 - 1) },
        { open: true },
        now,
      ),
    { message: 'Файл слишком старый. Сделайте фото сейчас.' },
  );
  assert.throws(
    () => validatePhoto({ type: 'image/png', size: 1, takenAt: at(50 - 121) }, open, now),
    /Фото сделано раньше, чем подтверждён предыдущий этап \(\d\d:\d\d:\d\d\)\. Сделайте новое фото сейчас\.$/,
  );
  assert.equal(
    validatePhoto({ type: 'image/png', size: 1, takenAt: at(50 - 119) }, open, now),
    at(50 - 119),
  );
});

test('окна фото', () => {
  const g = gate();
  const p = packAll();
  assert.equal(photoWindow(p, 'devices', g).open, false);
  assert.match(photoWindow(p, 'devices', g).why, /^Фото зафиксированы переносом в коробку/);
  assert.equal(photoWindow(p, 'box', g).open, false);
  assert.equal(photoWindow(p, 'sealed', g).open, true);
  assert.equal(photoWindow(p, 'sealed', gate({ sealed: true })).open, false);
});

test('повтор итоговых проверок сбрасывает упаковку, кроме сервисной работы', () => {
  const p = packAll();
  assert.deepEqual(invalidatePacking(p, { serviceWork: false }).checks, {});
  assert.deepEqual(invalidatePacking(p, { serviceWork: true }), p);
});

test('подпись: атрибуция и пометки размещения не сбрасывают упаковку, настройки — сбрасывают', () => {
  const base = { id: 't1', version: 2, positions: kit.positions, rev: 3 };
  const sig = (configuration) =>
    packingSignature({ configuration, bound: kit.bound, worker: 'tech' });
  const same = sig({
    ...base,
    rev: 4,
    publishedByName: 'X',
    publishedByEmail: 'x@y',
    createdByName: 'A',
    updatedByAt: '1',
    demoAttributionSeeded: true,
    layoutNote: { rev: 4 },
  });
  assert.equal(same, sig(base));
  const changed = structuredClone(base);
  changed.positions[0] = { ...changed.positions[0], params: { mode: 'x' } };
  assert.notEqual(sig(changed), sig(base));
});
