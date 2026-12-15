import assert from 'node:assert/strict';
import test from 'node:test';
import { createTemplateMethods } from './application-methods.ts';
import { PUBLISH_TEXTS } from './publish.ts';
import { DECISION_TEXTS } from './decisions.ts';
import { changeWorkCategories, configDiff, REPORT_TEXTS } from './report.ts';
import { createTemplateEditorMethods } from '../template_editor/application-methods.ts';
import { createTemplateEditorApplicationClient } from '../template_editor/application-methods.ts';
import { createEditorSession } from '../template_editor/editor-session.ts';
import { catalogV812 } from '../template_editor/catalog.ts';
import { templatesState } from './fixtures/templates-state.ts';

class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const engineer = { role: 'engineer', actorId: 'u-eng', objectId: 'o1' };
const admin = { role: 'admin', actorId: 'u-adm', objectId: 'o1' };

function api(state = templatesState()) {
  const box = { state };
  const deps = {
    read: () => structuredClone(box.state),
    save: (next) => (box.state = next),
    ApiError,
    now: () => '2026-02-01T10:00:00.000Z',
  };
  const app = { ...createTemplateMethods(deps), ...createTemplateEditorMethods(deps) };
  return { box, app };
}

async function editDraft(app, templateId, change) {
  const client = createTemplateEditorApplicationClient(app, () => ({
    role: engineer.role,
    actorId: engineer.actorId,
  }));
  const session = createEditorSession({ api: client, objectId: 'o1', templateId });
  await session.load();
  await change(session);
  const saved = await session.save();
  assert.equal(saved.ok, true, JSON.stringify(session.state.toast));
}

const revision = async (app) => (await app.listTemplateFamilies(engineer)).revision;

async function publishedFamily() {
  const { box, app } = api();
  const created = await app.createTemplate({
    ...engineer,
    name: 'Студия',
    expectedRevision: await revision(app),
  });
  const v1 = created.templateId;
  return { box, app, v1 };
}

test('выпуск v1: «Проверьте шаблон» без головы, затем модалка без отчёта и обязательное обоснование', async () => {
  const { box, app, v1 } = await publishedFamily();
  const empty = await app.previewTemplatePublish({ ...engineer, templateId: v1 });
  assert.equal(empty.ok, false);
  assert.equal(empty.title, PUBLISH_TEXTS.checkTitle);
  assert.deepEqual(empty.errors, ['Нужна хотя бы одна голова']);
  await assert.rejects(
    app.publishTemplate({
      ...engineer,
      templateId: v1,
      reason: 'Первый выпуск',
      expectedRevision: await revision(app),
    }),
    (error) => error.code === 'VALIDATION' && error.message === 'Нужна хотя бы одна голова',
  );

  await editDraft(app, v1, (s) => s.addPosition({ type: 'head-speaker', room: 'r0' }));
  const ready = await app.previewTemplatePublish({ ...engineer, templateId: v1 });
  assert.equal(ready.ok, true);
  assert.equal(ready.title, 'Выпуск версии v1');
  assert.equal(ready.report, null);
  assert.equal(ready.reasonLabel, 'Обоснование необходимости изменений (обязательно)');
  assert.equal(ready.notice, PUBLISH_TEXTS.notice);

  await assert.rejects(
    app.publishTemplate({
      ...engineer,
      templateId: v1,
      reason: '   ',
      expectedRevision: await revision(app),
    }),
    (error) => error.code === 'VALIDATION' && error.message === 'Обоснование обязательно',
  );
  await assert.rejects(
    app.publishTemplate({ ...admin, templateId: v1, reason: 'x', expectedRevision: 0 }),
    (error) => error.code === 'FORBIDDEN',
  );
  await assert.rejects(app.previewTemplatePublish({ ...admin, templateId: v1 }), (error) =>
    ['FORBIDDEN'].includes(error.code),
  );
  const done = await app.publishTemplate({
    ...engineer,
    templateId: v1,
    reason: '  Первый выпуск ',
    expectedRevision: await revision(app),
  });
  assert.equal(done.message, 'Версия опубликована. Автоматически обновлено: 0');
  const t = box.state.templates.find((item) => item.id === v1);
  assert.equal(t.published, true);
  assert.equal(t.reason, 'Первый выпуск');
  assert.equal(t.publishedBy, 'u-eng');
  assert.equal(t.publishedByName, 'Инженер Демо');
  assert.equal('changeReport' in t, false);
  assert.equal(box.state.codeLedger[t.family][t.positions[0].code], t.positions[0].positionId);
  assert.match(
    box.state.audit[0].text,
    /^Выпущена Студия v1; основание: Первый выпуск; автоматически обновлено неначатых квартир: 0$/,
  );
  await assert.rejects(
    app.publishTemplate({
      ...engineer,
      templateId: v1,
      reason: 'Повтор',
      expectedRevision: await revision(app),
    }),
    (error) => error.code === 'CONFLICT' && error.reason === 'TEMPLATE_PUBLISHED',
  );
});

test('выпуск v2: отчёт изменений, автообновление только неначатых квартир, отчёт версии', async () => {
  const { box, app, v1 } = await publishedFamily();
  await editDraft(app, v1, (s) => s.addPosition({ type: 'head-speaker', room: 'r0' }));
  await app.publishTemplate({
    ...engineer,
    templateId: v1,
    reason: 'Первый выпуск',
    expectedRevision: await revision(app),
  });
  const published = box.state.templates.find((item) => item.id === v1);
  const assigned = (id, extra = {}) => ({
    id,
    number: id,
    obj: 'o1',
    tpl: v1,
    version: 1,
    snapshot: structuredClone(published),
    ...extra,
  });
  box.state.rows.push(
    assigned('q-free'),
    assigned('q-started', { started: true }),
    assigned('q-bound', { bound: { H1: 'x' } }),
    assigned('q-resident', { resident: true }),
    assigned('q-shipped', { shipped: true }),
  );
  const { templateId: v2 } = await app.createTemplateVersion({
    ...engineer,
    templateId: v1,
    expectedRevision: await revision(app),
  });
  await editDraft(app, v2, (s) => s.addRoom('Кухня'));
  const preview = await app.previewTemplatePublish({ ...engineer, templateId: v2 });
  assert.equal(preview.title, 'Выпуск версии v2');
  assert.equal(preview.report.title, REPORT_TEXTS.title);
  assert.deepEqual(preview.report.rows, [
    {
      label: 'Схема, комментарии к размещению / состав комнат',
      type: 'Названия и размещение',
      categories:
        'Применение названий и комнат; Проверка размещения и связанных функций; Обновление схемы и упаковка',
    },
  ]);
  const draftReport = await app.getTemplateVersionReport({ ...admin, templateId: v2 });
  assert.equal(draftReport.reason, 'Обоснование выпуска: Заполняется при публикации');

  const done = await app.publishTemplate({
    ...engineer,
    templateId: v2,
    reason: 'Добавлена кухня',
    expectedRevision: await revision(app),
  });
  assert.deepEqual(done.updatedIds, ['q-free']);
  assert.equal(done.message, 'Версия опубликована. Автоматически обновлено: 1');
  const row = (id) => box.state.rows.find((item) => item.id === id);
  assert.equal(row('q-free').tpl, v2);
  assert.equal(row('q-free').snapshot.rooms.at(-1).name, 'Кухня');
  for (const id of ['q-started', 'q-bound', 'q-resident', 'q-shipped'])
    assert.equal(row(id).tpl, v1, id);

  const report = await app.getTemplateVersionReport({ ...admin, templateId: v2 });
  assert.equal(report.title, 'Отчёт · Студия v2');
  assert.equal(report.reason, 'Обоснование выпуска: Добавлена кухня');
  assert.equal(report.rows.length, 1);
  await assert.rejects(
    app.getTemplateVersionReport({ ...admin, templateId: v1 }),
    (error) => error.code === 'NOT_FOUND',
  );
});

test('автообновление при выпуске: матрица условий commitPublish 8.12', async () => {
  const { box, app, v1 } = await publishedFamily();
  await editDraft(app, v1, (s) => s.addPosition({ type: 'head-speaker', room: 'r0' }));
  await app.publishTemplate({
    ...engineer,
    templateId: v1,
    reason: 'Первый выпуск',
    expectedRevision: await revision(app),
  });
  const published = box.state.templates.find((item) => item.id === v1);
  const assigned = (id, extra = {}) => ({
    id,
    number: id,
    obj: 'o1',
    tpl: v1,
    version: 1,
    snapshot: structuredClone(published),
    checks: { H1: 'ok' },
    physicalIdentities: { H1: { serial: 'S-1' } },
    ...extra,
  });
  // Обновляются: hasBegun=false, нет открытого сервиса и активного изменения.
  const updated = {
    'q-free': {},
    'q-paused-only': { paused: true },
    'q-pending-only': { pending: true },
    'q-closed-service': {},
    'q-foreign-service': {},
    'q-closed-change': { changeWork: { id: 'W1', kind: 'update', status: 'Завершена' } },
    'q-canceled-change': { changeWork: { id: 'W2', kind: 'update', status: 'Отменена' } },
    'q-closed-case': { workCase: { id: 'wc-W3', kind: 'service', status: 'Завершена' } },
  };
  // Не обновляются: глубокое состояние строки не меняется.
  const kept = {
    'q-started': { started: true },
    'q-sealed': { sealed: true },
    'q-shipped': { shipped: true },
    'q-bound': { bound: { H1: 'dev-1' } },
    'q-steps': { workflow: { steps: { power: true } } },
    'q-resident': { resident: true },
    'q-open-service': {},
    'q-previous-service': { service: { id: 'old', status: 'Закрыто' } },
    'q-service-flag': { service: true },
    'q-active-change': { changeWork: { id: 'W4', kind: 'update', status: 'Назначена' } },
    'q-rework': { rework: true },
    'q-open-case': { workCase: { id: 'wc-W5', kind: 'service', status: 'На подтверждении' } },
    'q-other-object': { obj: 'o2' },
    'q-other-family': { snapshot: { ...structuredClone(published), family: 'other' } },
  };
  for (const [id, extra] of Object.entries({ ...updated, ...kept }))
    box.state.rows.push(assigned(id, extra));
  box.state.services = [
    { id: 'S1', apt: 'q-open-service', status: 'На подтверждении' },
    { id: 'S6', apt: 'q-previous-service', status: 'Работы начаты' },
    { id: 'S2', apt: 'q-closed-service', status: 'Закрыто' },
    { id: 'S3', apt: 'q-closed-service', status: 'Отозвана' },
    { id: 'S4', apt: 'q-other-object', status: 'Работы начаты' },
  ];
  // Открытая заявка другой квартиры не блокирует q-foreign-service.
  box.state.services.push({ id: 'S5', apt: 'q-started', status: 'Работы начаты' });
  const before = new Map(
    Object.keys(kept).map((id) => [id, structuredClone(box.state.rows.find((r) => r.id === id))]),
  );

  const { templateId: v2 } = await app.createTemplateVersion({
    ...engineer,
    templateId: v1,
    expectedRevision: await revision(app),
  });
  await editDraft(app, v2, (s) => s.addRoom('Кухня'));
  const stale = (await revision(app)) - 1;
  const untouchedState = structuredClone(box.state);
  await assert.rejects(
    app.publishTemplate({ ...engineer, templateId: v2, reason: 'x', expectedRevision: stale }),
    (error) => error.code === 'CONFLICT',
  );
  await assert.rejects(
    app.publishTemplate({
      ...admin,
      templateId: v2,
      reason: 'x',
      expectedRevision: await revision(app),
    }),
    (error) => error.code === 'FORBIDDEN',
  );
  assert.deepEqual(box.state, untouchedState, 'отказ без побочных записей');

  const done = await app.publishTemplate({
    ...engineer,
    templateId: v2,
    reason: 'Добавлена кухня',
    expectedRevision: await revision(app),
  });
  assert.deepEqual([...done.updatedIds].sort(), Object.keys(updated).sort());
  assert.ok(
    JSON.stringify(box.state.audit).includes('автоматически обновлено неначатых квартир: 8'),
  );
  const template = box.state.templates.find((item) => item.id === v2);
  for (const id of Object.keys(updated)) {
    const row = box.state.rows.find((item) => item.id === id);
    assert.equal(row.tpl, v2, id);
    assert.equal(row.version, 2, id);
    assert.equal(row.snapshot.rooms.at(-1).name, 'Кухня', id);
    assert.notEqual(row.snapshot, template, id);
    assert.deepEqual(row.checks, {}, id);
    assert.deepEqual(row.physicalIdentities, {}, id);
    assert.equal(row.paused, false, id);
  }
  for (const [id, row] of before)
    assert.deepEqual(
      box.state.rows.find((item) => item.id === id),
      row,
      id,
    );
});

test('configDiff: типы изменений и категории работ как в 8.12', () => {
  const cat = catalogV812();
  assert.deepEqual(configDiff(cat, null, { positions: [{ code: 'H1' }] })[0], {
    type: 'Первичная конфигурация',
    label: 'Создана первая версия',
    codes: ['H1'],
    before: null,
    after: null,
  });
  const base = { positions: [{ code: 'H1', name: 'A' }], scenarios: [{ id: 's1', name: 'Утро' }] };
  const diff = configDiff(cat, base, {
    positions: [{ code: 'H1', name: 'B' }],
    scenarios: [],
    description: 'Текст',
  });
  assert.deepEqual(
    diff.map((item) => [item.type, item.label]),
    [
      ['Названия и размещение', 'Названия / комнаты H1'],
      ['Сценарии', 'Удалён: Утро'],
      ['Описание', 'Информационный текст без изменения настроек'],
    ],
  );
  assert.deepEqual(changeWorkCategories({ type: 'Описание' }), ['Без вмешательства наладчика']);
  assert.deepEqual(changeWorkCategories({ type: '?' }), ['Проверка изменений инженером']);
});

test('«Решения по квартирам»: только начатые квартиры, решения общей модели скрывают строку', async () => {
  const { box, app } = api();
  await assert.rejects(app.getTemplateVersionDecisions({ ...admin, templateId: 'tA2' }), (error) =>
    ['FORBIDDEN'].includes(error.code),
  );
  await assert.rejects(
    app.getTemplateVersionDecisions({ ...engineer, templateId: 'tA1' }),
    (error) => error.code === 'NOT_FOUND',
  );
  const before = await app.getTemplateVersionDecisions({ ...engineer, templateId: 'tA2' });
  assert.equal(before.title, 'Решения по квартирам · v2');
  assert.equal(before.intro, DECISION_TEXTS.intro);
  const ids = before.rows.map((row) => row.id);
  assert.ok(ids.length > 0);
  assert.ok(!ids.includes('a06'), 'оставленная с обоснованием не показывается');
  const target = before.rows[0];
  assert.equal(target.keepVersion, 1);
  // Состояние – бейдж комплекта как в реестре, без своей подписи.
  assert.equal('state' in target, false);
  assert.equal(typeof target.kit.kitLabel, 'string');
  // Запись decideTemplateVersion (template-versions.decideVersion): { family, version, choice, reason }.
  box.state.rows.find((row) => row.id === target.id).versionDecisions = [
    { family: 'fA', version: 2, choice: 'keep', reason: 'Согласовано' },
  ];
  const after = await app.getTemplateVersionDecisions({ ...engineer, templateId: 'tA2' });
  assert.deepEqual(
    after.rows.map((row) => row.id),
    ids.filter((id) => id !== target.id),
  );
});
