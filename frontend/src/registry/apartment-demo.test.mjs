// UC-02 на границе API ЛК (демо-эмулятор R4): роль и объект — только из сессии, второй объект,
// перечитывание хранилища, устаревший снимок, HTTP-маршруты.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApplicationApi } from '../demo/application-api.ts';
import { migrateRegistryState } from '../api/registry-state.ts';
import { createLazyApplicationApi } from '../api/application.ts';
import { applicationRoutes } from '../api/http-application.ts';
import { registryForWorkspace } from '../cabinet-route.ts';

const KEY = 'smarthome-sdds-registry-v1';
function storage() {
  const memory = new Map();
  return {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, String(value)),
    removeItem: (key) => memory.delete(key),
    raw: () => JSON.parse(memory.get(KEY)),
    writes: () => memory.get(KEY),
  };
}
const row = (number, extra = {}) => ({
  line: 2,
  number,
  floor: '',
  section: '',
  extra: '',
  ...extra,
});

test('инженер добавляет и импортирует в объект A; перечитывание сохраняет строки', async () => {
  const store = storage();
  const api = createDemoApplicationApi(store);
  const before = await api.getRegistry({ objectId: 'o1' });
  assert.equal(before.capabilities.engineer.apartments, true);
  const { externalId, revision } = await api.suggestApartmentExternalId({ objectId: 'o1' });
  const added = await api.createApartment({
    objectId: 'o1',
    number: '601',
    floor: '6',
    section: '1',
    extra: '',
    externalId,
    expectedRevision: revision,
  });
  assert.equal(added.message, `Квартира 601 добавлена · внешний ID ${externalId}`);
  const preview = await api.previewApartmentImport({
    objectId: 'o1',
    fileName: 'list.xlsx',
    rows: [row('601'), row('602', { line: 3 }), row('603', { line: 4, floor: 'x' })],
  });
  assert.deepEqual(preview.counts, { new: 1, exists: 1, error: 1 });
  const imported = await api.commitApartmentImport({
    objectId: 'o1',
    fileName: 'list.xlsx',
    rows: preview.items.filter((item) => item.selected),
    expectedRevision: preview.revision,
  });
  assert.equal(imported.message, 'Импортировано квартир: 1');
  const after = await createDemoApplicationApi(store).getRegistry({ objectId: 'o1' });
  assert.equal(after.rows.length, before.rows.length + 2);
  assert.equal(after.revision, before.revision + 2);
  const created = after.rows.find((item) => item.number === '602');
  assert.equal(created.kitLabel, 'Не готов к сборке');
  assert.equal(created.templateLabel, 'Не назначен');
  assert.equal(created.section, 1);
  assert.equal(created.floor, '');
  assert.equal(created.obj, 'o1');
  assert.match(created.externalId, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.deepEqual(
    store.raw().registryAudit.map((item) => item.text),
    [
      'Импортировано квартир из list.xlsx: 1',
      `Добавлена квартира 601 (Объект 1), внешний ID ${externalId}`,
    ],
  );
});

test('Р-02, Р-137: Администратор добавляет и импортирует квартиры; аудит от его роли', async () => {
  const store = storage();
  const api = createDemoApplicationApi(store);
  await api.switchDemoAccount({ actorId: 'admin' });
  const before = await api.getRegistry({ objectId: 'o1' });
  assert.equal(before.capabilities.admin.apartments, true);
  const { externalId, revision } = await api.suggestApartmentExternalId({ objectId: 'o1' });
  const added = await api.createApartment({
    objectId: 'o1',
    number: '701',
    floor: '7',
    section: '1',
    extra: '',
    externalId,
    expectedRevision: revision,
  });
  assert.equal(added.message, `Квартира 701 добавлена · внешний ID ${externalId}`);
  const preview = await api.previewApartmentImport({
    objectId: 'o1',
    fileName: 'list.xlsx',
    rows: [row('701'), row('702', { line: 3 })],
  });
  assert.deepEqual(preview.counts, { new: 1, exists: 1, error: 0 });
  const imported = await api.commitApartmentImport({
    objectId: 'o1',
    fileName: 'list.xlsx',
    rows: preview.items.filter((item) => item.selected),
    expectedRevision: preview.revision,
  });
  assert.equal(imported.message, 'Импортировано квартир: 1');
  const state = store.raw();
  assert.ok(['701', '702'].every((n) => state.rows.some((r) => r.obj === 'o1' && r.number === n)));
  assert.ok(state.audit.slice(0, 2).every((entry) => entry.role === 'admin'));
});

test('второй объект B: квартира видна только в B и переживает перечитывание; A без чужих строк', async () => {
  const store = storage();
  const api = createDemoApplicationApi(store);
  const a0 = await api.getRegistry({ objectId: 'o1' });
  const b0 = await api.getRegistry({ objectId: 'o2' });
  assert.equal(b0.capabilities.engineer.apartments, true);
  assert.equal(b0.objectLabel, 'Объект 2');
  // Номер 101 уже есть в A, но в B он свободен.
  const { revision } = await api.suggestApartmentExternalId({ objectId: 'o2' });
  // Подмена роли в теле запроса отклоняется сессией, подпись объекта из тела игнорируется.
  await assert.rejects(
    api.createApartment({
      objectId: 'o2',
      number: '101',
      section: '1',
      expectedRevision: revision,
      role: 'admin',
    }),
    { code: 'FORBIDDEN' },
  );
  const result = await api.createApartment({
    objectId: 'o2',
    number: '101',
    section: '1',
    expectedRevision: revision,
    objectLabel: 'Чужой',
  });
  const fresh = createDemoApplicationApi(store);
  const a1 = await fresh.getRegistry({ objectId: 'o1' });
  const b1 = await fresh.getRegistry({ objectId: 'o2' });
  assert.deepEqual(
    a1.rows.map((item) => item.id),
    a0.rows.map((item) => item.id),
  );
  assert.deepEqual(
    b1.rows.map((item) => [item.id, item.number, item.obj]),
    [[result.apartment.id, '101', 'o2']],
  );
  assert.equal(b1.rows[0].kitLabel, 'Не готов к сборке');
  assert.match(
    store.raw().registryAudit[0].text,
    /^Добавлена квартира 101 \(Объект 2\), внешний ID /,
  );
  // Импорт в A видит 101 как существующую, в B — тоже (уже добавлена), 102 в B новая.
  const inA = await fresh.previewApartmentImport({
    objectId: 'o1',
    fileName: 'a.xlsx',
    rows: [row('102')],
  });
  assert.equal(inA.items[0].status, 'exists');
  const inB = await fresh.previewApartmentImport({
    objectId: 'o2',
    fileName: 'b.xlsx',
    rows: [row('101'), row('102', { line: 3 })],
  });
  assert.deepEqual(
    inB.items.map((item) => item.status),
    ['exists', 'new'],
  );
  assert.equal(b0.rows.length, 0);
});

test('нет доступа: другие роли, отель, чужой объект; ничего не записано', async () => {
  const store = storage();
  const api = createDemoApplicationApi(store);
  await api.getRegistry({ objectId: 'o1' });
  const snapshot = store.writes();
  const calls = (objectId) => [
    () => api.suggestApartmentExternalId({ objectId }),
    () => api.createApartment({ objectId, number: '900', section: '1', expectedRevision: 0 }),
    () => api.previewApartmentImport({ objectId, fileName: 'a.xlsx', rows: [row('900')] }),
    () =>
      api.commitApartmentImport({
        objectId,
        fileName: 'a.xlsx',
        rows: [row('900')],
        expectedRevision: 0,
      }),
  ];
  // Инженер: отель o3 и несуществующий объект недоступны.
  for (const objectId of ['o3', 'nope'])
    for (const call of calls(objectId)) await assert.rejects(call, { code: 'NOT_FOUND' });
  for (const actorId of ['rp', 'w1', 'manager']) {
    await api.switchDemoAccount({ actorId });
    const registry = await api.getRegistry({ objectId: 'o1' });
    const role = registry.session.role;
    assert.notEqual(registry.capabilities[role].apartments, true, actorId);
    for (const call of calls('o1'))
      await assert.rejects(call, (error) => ['FORBIDDEN', 'NOT_FOUND'].includes(error.code));
  }
  assert.equal(store.writes(), snapshot);
});

test('устаревшая ревизия формы/предпросмотра: конфликт без записи и без успеха', async () => {
  const store = storage();
  const api = createDemoApplicationApi(store);
  const form = await api.suggestApartmentExternalId({ objectId: 'o1' });
  const preview = await api.previewApartmentImport({
    objectId: 'o1',
    fileName: 'a.xlsx',
    rows: [row('901')],
  });
  // Параллельное изменение в другом объекте тоже меняет ревизию хранилища.
  const other = await api.suggestApartmentExternalId({ objectId: 'o2' });
  await api.createApartment({
    objectId: 'o2',
    number: '1',
    section: '1',
    expectedRevision: other.revision,
  });
  const snapshot = store.writes();
  await assert.rejects(
    api.createApartment({
      objectId: 'o1',
      number: '900',
      section: '1',
      externalId: form.externalId,
      expectedRevision: form.revision,
    }),
    { code: 'CONFLICT' },
  );
  await assert.rejects(
    api.commitApartmentImport({
      objectId: 'o1',
      fileName: 'a.xlsx',
      rows: preview.items,
      expectedRevision: preview.revision,
    }),
    { code: 'CONFLICT' },
  );
  assert.equal(store.writes(), snapshot);
});

test('схема состояния: созданные строки проверяются при чтении', async () => {
  const store = storage();
  const api = createDemoApplicationApi(store);
  const { revision } = await api.suggestApartmentExternalId({ objectId: 'o2' });
  await api.createApartment({
    objectId: 'o2',
    number: '700',
    section: '1',
    expectedRevision: revision,
  });
  const state = store.raw();
  assert.ok(migrateRegistryState(state));
  const broken = (patch) => {
    const copy = structuredClone(state);
    Object.assign(copy.rows.at(-1), patch);
    return copy;
  };
  for (const patch of [
    { section: 0 },
    { floor: 300 },
    { externalId: 'bad' },
    { number: ' 700' },
    { obj: 'o3' },
    { obj: 'o9' },
  ])
    assert.throws(() => migrateRegistryState(broken(patch)), JSON.stringify(patch));
  assert.ok(migrateRegistryState(broken({ number: '101' })), 'номер 101 свободен в o2');
  assert.throws(() => migrateRegistryState(broken({ obj: 'o1', number: '101' })));
  const dup = structuredClone(state);
  dup.rows.push({ ...dup.rows.at(-1), id: 'a99', number: '701' });
  assert.throws(() => migrateRegistryState(dup), 'повтор внешнего ID');
  // Повреждённые данные не открываются молча: реестр сообщает об ошибке.
  store.setItem(KEY, JSON.stringify(broken({ section: 0 })));
  await assert.rejects(createDemoApplicationApi(store).getRegistry({ objectId: 'o1' }), {
    code: 'CORRUPT',
  });
});

test('HTTP-маршруты, ленивый API и API выбранного объекта содержат операции UC-02', async () => {
  const names = [
    'suggestApartmentExternalId',
    'previewApartmentImport',
    'createApartment',
    'commitApartmentImport',
  ];
  for (const name of names) {
    assert.ok(applicationRoutes[name]);
    assert.equal(typeof createLazyApplicationApi()[name], 'function');
  }
  assert.equal(applicationRoutes.suggestApartmentExternalId, '/previews/apartment-external-id');
  assert.equal(applicationRoutes.previewApartmentImport, '/previews/apartment-import');
  assert.equal(applicationRoutes.createApartment, '/commands/create-apartment');
  assert.equal(applicationRoutes.commitApartmentImport, '/commands/import-apartments');
  const seen = [];
  const fake = Object.fromEntries(names.map((name) => [name, async (input) => seen.push(input)]));
  const scoped = registryForWorkspace(fake, {
    selectedObjectId: 'o2',
    account: { id: 'engineer' },
    role: 'engineer',
  });
  for (const name of names) await scoped[name]({ objectId: 'o1', number: '1' });
  assert.deepEqual(
    seen.map((input) => input.objectId),
    ['o2', 'o2', 'o2', 'o2'],
  );
});
