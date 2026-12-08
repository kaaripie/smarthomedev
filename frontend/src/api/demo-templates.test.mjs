// Штатный сид шаблонов: две синтетические конфигурации (не выгрузка эталонных квартир). Новое
// демо / демосброс получают состав, настройки, план, сценарии и проверки; сохранённые состояния
// не дополняются. Ожидания по названиям – для примеров этого сида, правила – по 8.12.
import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateRegistryState } from './registry-state.mjs';
import { initialRegistryState } from '../demo/initial-state.mjs';
import { assemblyManifest } from './assembly-start.mjs';
import { createDemoApi } from './demo.mjs';
import { createDemoApplicationApi } from '../demo/application-api.mjs';
import { can } from '../domain.mjs';
import { catalogV812 } from '../template_editor/catalog.mjs';
import { validateTemplate } from '../template_editor/validate.mjs';
import { templateEditorScenarioHooks } from '../scenarios/v8_12.mjs';

const KEY = 'smarthome-sdds-registry-v1';
function storage(value) {
  const memory = new Map(value ? [[KEY, JSON.stringify(value)]] : []);
  return {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, v) => memory.set(key, String(v)),
    removeItem: (key) => memory.delete(key),
    raw: () => JSON.parse(memory.get(KEY)),
  };
}
const tpl = (state, id) => state.templates.find((t) => t.id === id);

test('штатный «Однокомнатная» v2: комнаты, H1, двухканальный S1, настройки, план, сценарии, проверки', () => {
  const state = initialRegistryState();
  const t1 = tpl(state, 't1');
  assert.equal(t1.name, 'Однокомнатная');
  assert.equal(t1.version, 2);
  assert.equal(t1.published, true);
  assert.deepEqual(
    t1.rooms.map((r) => r.name),
    ['Без комнаты', 'Гостиная', 'Холл', 'Ванная комната'],
  );
  assert.deepEqual(
    t1.positions.map((p) => p.code),
    ['H1', 'S1', 'Ws1', 'Ms1', 'S2'],
  );
  const h1 = t1.positions.find((p) => p.code === 'H1');
  assert.equal(h1.type, 'head-speaker');
  const s1 = t1.positions.find((p) => p.code === 'S1');
  assert.deepEqual(
    s1.channels.map((c) => c.name),
    ['Верхний свет', 'Подсветка ниши'],
  );
  assert.equal(s1.channels[0].apply.load, true, 'настройки «Применять при наладке»');
  assert.equal(t1.pins.length, 6);
  assert.ok(
    t1.pins.some((p) => p.note),
    'комментарий к ярлыку',
  );
  assert.equal(t1.scenarios.length, 6);
  assert.ok(t1.scenarios.some((s) => s.mode === 'Облачный'));
  assert.ok(t1.scenarios.some((s) => s.mode === 'Локальный'));
  assert.deepEqual(
    t1.engineerChecks.map((c) => c.mode),
    ['offline', 'online', 'additional'],
  );
  assert.deepEqual(state.codeLedger.t1, {
    H1: 't1:H1',
    S1: 't1:S1',
    Ws1: 't1:Ws1',
    Ms1: 't1:Ms1',
    S2: 't1:S2',
  });
  for (const p of t1.positions) assert.equal(p.positionId, state.codeLedger.t1[p.code]);
});

test('штатный «Двухкомнатная» v1: спальня и несколько головных H1/H2/H3', () => {
  const t2 = tpl(initialRegistryState(), 't2');
  assert.equal(t2.name, 'Двухкомнатная');
  assert.ok(t2.rooms.some((r) => r.name === 'Детская'));
  assert.deepEqual(
    t2.positions.filter((p) => p.type.startsWith('head-')).map((p) => p.code),
    ['H1', 'H2', 'H3'],
  );
});

test('сид проходит проверки публикации 8.12 и покрывает виды условий и действий', () => {
  const state = initialRegistryState();
  for (const id of ['t1', 't2']) {
    const t = tpl(state, id);
    assert.deepEqual(
      validateTemplate(catalogV812(), t, {
        scenarioErrors: templateEditorScenarioHooks.scenarioErrors,
      }),
      [],
      id,
    );
  }
  const all = ['t1', 't2'].flatMap((id) => tpl(state, id).scenarios);
  const kinds = (list) => new Set(list.flatMap((x) => x.map((item) => item.kind)));
  const conditions = kinds(all.map((s) => s.conditions));
  const actions = kinds(all.map((s) => s.actions));
  for (const kind of ['phrase', 'device', 'weekly', 'datetime'])
    assert.ok(conditions.has(kind), kind);
  for (const kind of [
    'device',
    'delay',
    'push',
    'sms',
    'speaker',
    'scenario_status',
    'run_scenario',
  ])
    assert.ok(actions.has(kind), kind);
  assert.ok(
    all.some((s) => s.deviceLinks.includes('AND')),
    'группа И',
  );
  const s2 = tpl(state, 't1').positions.find((p) => p.code === 'S2');
  assert.equal(s2.params.lightType, 'standby');
  assert.equal(s2.apply.lightType, true);
});

test('снимки назначенных квартир сида совпадают с опубликованным составом; сборка доступна', () => {
  const state = initialRegistryState();
  for (const row of state.rows.filter((r) => r.tpl && !r.resident)) {
    const t = tpl(state, row.tpl);
    assert.deepEqual(row.snapshot, t, row.id);
    if (!row.started && !row.shipped)
      assert.equal(assemblyManifest(row, state.templates).reason, '');
  }
  const manifest = assemblyManifest(
    state.rows.find((r) => r.id === 'a2'),
    state.templates,
  );
  assert.equal(manifest.total, 5);
});

test('без персональных данных: только id демо-аккаунтов и синтетические даты', () => {
  const text = JSON.stringify(initialRegistryState().templates);
  assert.doesNotMatch(text, /@|ByName|ByEmail|demoAttributionSeeded/);
  const t1 = tpl(initialRegistryState(), 't1');
  assert.equal(t1.publishedBy, 'engineer');
});

test('сохранённое состояние не дополняется: и schema 1, и schema 2 остаются как были', () => {
  const fresh = initialRegistryState();
  const legacy = migrateRegistryState({ schema: 1, revision: 3, rows: fresh.rows.map(stripRow) });
  assert.equal(tpl(legacy, 't1').positions, undefined);
  assert.equal(legacy.codeLedger, undefined);
  const saved = structuredClone(legacy);
  const again = migrateRegistryState(saved);
  assert.deepEqual(again.templates, legacy.templates);
  assert.deepEqual(
    again.rows.map((r) => r.snapshot),
    legacy.rows.map((r) => r.snapshot),
    'начатые квартиры сохраняют свой снимок',
  );
});

function stripRow(row) {
  const { snapshot, obj, ...rest } = row;
  void snapshot;
  void obj;
  return rest;
}

test('целевой путь: новая квартира → шаблон «Однокомнатная» v2 → состав для начала сборки есть', async () => {
  const store = storage();
  const app = createDemoApplicationApi(store);
  const { externalId, revision } = await app.suggestApartmentExternalId({ objectId: 'o1' });
  const added = await app.createApartment({
    objectId: 'o1',
    number: '601',
    floor: '6',
    section: '1',
    extra: '',
    externalId,
    expectedRevision: revision,
  });
  const legacy = createDemoApi(store);
  const role = ['rp', 'admin', 'engineer'].find((r) => can(r, 'template'));
  const state = store.raw();
  await legacy.assign({
    role,
    kind: 'template',
    ids: [added.apartment.id],
    targetId: 't1',
    expectedRevision: state.revision,
  });
  const after = store.raw();
  const row = after.rows.find((r) => r.id === added.apartment.id);
  assert.equal(row.snapshot.positions.length, 5);
  const manifest = assemblyManifest(row, after.templates);
  assert.equal(manifest.reason, '');
  assert.equal(manifest.total, 5);
});
