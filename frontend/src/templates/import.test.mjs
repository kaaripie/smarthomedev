import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { createTemplateMethods } from './application-methods.mjs';
import { APPLIED_TEXTS, IMPORT_MAX_BYTES, IMPORT_TEXTS } from './import.mjs';
import {
  createTemplateEditorApplicationClient,
  createTemplateEditorMethods,
} from '../template_editor/application-methods.mjs';
import { createEditorSession } from '../template_editor/editor-session.mjs';
import { templateApplicationRoutes } from './routes.mjs';
import { templateOperations } from './contract.mjs';
import { templatesState } from './fixtures/templates-state.mjs';

class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const engineer = { role: 'engineer', actorId: 'u-eng', objectId: 'o1' };
const admin = { role: 'admin', actorId: 'u-adm', objectId: 'o1' };
const rp = { role: 'rp', actorId: 'u-rp', objectId: 'o1' };
const FIXTURES = new URL('./fixtures/import/', import.meta.url);

function api(state = templatesState()) {
  const box = { state };
  const deps = {
    read: () => structuredClone(box.state),
    save: (next) => (box.state = next),
    ApiError,
    now: () => '2026-02-01T10:00:00.000Z',
  };
  return { box, app: { ...createTemplateMethods(deps), ...createTemplateEditorMethods(deps) } };
}

// Повреждённый JSON задаётся строкой: такой файл не может лежать в проверяемом форматтером репозитории.
const BROKEN_TEXT = '{"format": "salut-template-ui-v8.0", "template": {\n';
const broken = () => ({ name: 'broken.json', size: BROKEN_TEXT.length, text: BROKEN_TEXT });
const file = (name) => {
  if (name === 'broken.json') return broken();
  const text = readFileSync(new URL(name, FIXTURES), 'utf8');
  return { name, size: Buffer.byteLength(text), text };
};
const allFiles = () => [broken(), ...readdirSync(FIXTURES).sort().map(file)];
const revision = async (app) => (await app.listTemplateFamilies(engineer)).revision;

test('проверка файлов: итог по каждому файлу, ошибки сохраняются, состояние не меняется', async () => {
  const { box, app } = api();
  const before = JSON.stringify(box.state);
  const preview = await app.previewTemplateImport({ ...engineer, files: allFiles() });
  assert.equal(preview.title, IMPORT_TEXTS.title);
  assert.equal(preview.intro, IMPORT_TEXTS.intro(5, 2));
  assert.equal(preview.submit, IMPORT_TEXTS.submit);
  assert.equal(preview.notice, IMPORT_TEXTS.notice);
  const byFile = Object.fromEntries(preview.items.map((item) => [item.file, item]));
  assert.equal(byFile['broken.json'].error, IMPORT_TEXTS.badJson);
  assert.equal(byFile['old-format.json'].error, IMPORT_TEXTS.badFormat);
  assert.equal(byFile['unknown-model.json'].error, 'Неизвестная модель S1');
  assert.equal(byFile['studio.json'].summary, 'Студия у окна · исходная v3');
  assert.equal(byFile['studio.json'].counts, 'Устройств: 2 · сценариев: 1');
  assert.equal(byFile['studio.json'].badge, IMPORT_TEXTS.ready);
  assert.equal(byFile['broken.json'].badge, IMPORT_TEXTS.error);
  assert.equal(JSON.stringify(box.state), before);
});

test('только ошибочные файлы: подтверждения нет', async () => {
  const { app } = api();
  const preview = await app.previewTemplateImport({
    ...engineer,
    files: [file('broken.json'), file('old-format.json')],
  });
  assert.equal(preview.submit, null);
  assert.equal(preview.intro, IMPORT_TEXTS.intro(2, 0));
});

test('ограничения на файлы: не более 30, не более 2,5 МБ, текст обязателен', async () => {
  const { app } = api();
  const many = Array.from({ length: 31 }, () => file('studio.json'));
  await assert.rejects(app.previewTemplateImport({ ...engineer, files: many }), {
    code: 'VALIDATION',
    reason: 'IMPORT_TOO_MANY_FILES',
    message: IMPORT_TEXTS.tooManyFiles,
  });
  await assert.rejects(app.previewTemplateImport({ ...engineer, files: [] }), {
    reason: 'IMPORT_FILES_REQUIRED',
  });
  const big = { name: 'big.json', size: IMPORT_MAX_BYTES + 1, text: '' };
  const padded = file('studio.json');
  padded.text = padded.text.replace('{', '{"pad":"' + 'я'.repeat(IMPORT_MAX_BYTES / 2) + '",');
  padded.size = 10; // заявленному клиентом размеру сервер не доверяет
  const missing = { name: 'missing.json', size: 10 };
  const preview = await app.previewTemplateImport({ ...engineer, files: [big, padded, missing] });
  assert.deepEqual(
    preview.items.map((item) => item.error),
    [IMPORT_TEXTS.tooBig, IMPORT_TEXTS.tooBig, IMPORT_TEXTS.unreadable],
  );
});

test('подтверждение: независимые черновики v1, имя «• импорт», ревизия, аудит', async () => {
  const { box, app } = api();
  const files = allFiles();
  const preview = await app.previewTemplateImport({ ...engineer, files });
  const selected = preview.items.filter((item) => item.ok).map((item) => item.index);
  const existing = box.state.templates.map((item) => item.id);
  await assert.rejects(
    app.commitTemplateImport({
      ...engineer,
      files,
      selected,
      expectedRevision: preview.revision - 1,
    }),
    { code: 'CONFLICT', reason: 'REVISION_MISMATCH' },
  );
  const result = await app.commitTemplateImport({
    ...engineer,
    files,
    selected,
    expectedRevision: preview.revision,
  });
  assert.equal(result.message, IMPORT_TEXTS.done(2));
  assert.equal(result.revision, preview.revision + 1);
  assert.deepEqual(
    result.created.map((item) => item.name),
    ['Студия у окна • импорт', 'Студия у окна • импорт 2'],
  );
  const created = box.state.templates.filter((item) => !existing.includes(item.id));
  assert.equal(created.length, 2);
  for (const t of created) {
    assert.equal(t.family, t.id);
    assert.equal(t.obj, 'o1');
    assert.equal(t.version, 1);
    assert.equal(t.published, false);
    assert.equal(t.createdBy, 'u-eng');
    for (const p of t.positions) assert.equal(box.state.codeLedger[t.id][p.code], p.positionId);
  }
  assert.deepEqual(
    created.map((t) => t.sourceVersion),
    [1, 3],
  );
  assert.equal(box.state.audit[0].text, IMPORT_TEXTS.audit(2));
  // Существующие шаблоны и квартиры не меняются.
  assert.deepEqual(
    box.state.templates.filter((item) => existing.includes(item.id)),
    templatesState().templates,
  );
  assert.deepEqual(box.state.rows, templatesState().rows);
});

test('персональные и служебные поля файла не сохраняются', async () => {
  const { box, app } = api();
  const sample = file('studio.json');
  const input = JSON.parse(sample.text);
  const marker = 'DISCARD-IMPORT-METADATA';
  Object.assign(
    input.template,
    Object.fromEntries(
      [
        'createdBy',
        'createdByName',
        'createdByEmail',
        'publishedBy',
        'publishedByName',
        'publishedByEmail',
        'ownerPhone',
      ].map((k) => [k, marker]),
    ),
  );
  input.template.people = [{ id: marker }];
  input.template.positions[1].installerPhone = marker;
  input.template.scenarios[0].authorEmail = marker;
  const serialized = JSON.stringify(input);
  const files = [{ ...sample, text: serialized, size: Buffer.byteLength(serialized) }];
  const result = await app.commitTemplateImport({
    ...engineer,
    files,
    selected: [0],
    expectedRevision: await revision(app),
  });
  const t = box.state.templates.find((item) => item.id === result.created[0].templateId);
  const text = JSON.stringify(t);
  for (const leaked of [marker, 'старое']) assert.equal(text.includes(leaked), false, leaked);
  for (const key of ['people', 'ownerPhone', 'baseSnapshot', 'changeReport', 'reason', 'rev'])
    assert.equal(key in t, false, key);
  assert.equal(t.publishedBy, undefined);
  assert.equal(t.revision, undefined);
  assert.equal('installerPhone' in t.positions[1], false);
  assert.equal('authorEmail' in t.scenarios[0], false);
  assert.equal(t.pins[1].note, 'У входной двери, 90 см от пола.');
});

test('импортированный черновик открывается и сохраняется редактором', async () => {
  const { app } = api();
  const result = await app.commitTemplateImport({
    ...engineer,
    files: [file('hall.json')],
    selected: [0],
    expectedRevision: await revision(app),
  });
  const templateId = result.created[0].templateId;
  const client = createTemplateEditorApplicationClient(app, () => ({
    role: engineer.role,
    actorId: engineer.actorId,
  }));
  const session = createEditorSession({ api: client, objectId: 'o1', templateId });
  await session.load();
  session.addRoom('Кухня');
  await session.addPosition({ type: 'head-speaker', room: 'r0' });
  const saved = await session.save();
  assert.equal(saved.ok, true, JSON.stringify(session.state.toast));
  const preview = await app.previewTemplatePublish({ ...engineer, templateId });
  assert.equal(preview.ok, true, JSON.stringify(preview.errors));
});

test('выбор: пустой или с ошибочным файлом отклоняется', async () => {
  const { app } = api();
  const files = [file('broken.json'), file('studio.json')];
  const expectedRevision = await revision(app);
  await assert.rejects(
    app.commitTemplateImport({ ...engineer, files, selected: [], expectedRevision }),
    { code: 'VALIDATION', message: IMPORT_TEXTS.selectRequired },
  );
  await assert.rejects(
    app.commitTemplateImport({ ...engineer, files, selected: [0, 1], expectedRevision }),
    { code: 'CONFLICT', reason: 'IMPORT_FILE_INVALID' },
  );
});

test('импорт – только инженеру в доступном объекте', async () => {
  const { box, app } = api();
  const files = [file('studio.json')];
  const before = JSON.stringify(box.state);
  for (const actor of [admin, rp]) {
    await assert.rejects(app.previewTemplateImport({ ...actor, files }), {
      code: 'FORBIDDEN',
      reason: 'TEMPLATES_WRITE_DENIED',
    });
    await assert.rejects(
      app.commitTemplateImport({ ...actor, files, selected: [0], expectedRevision: 0 }),
      { code: 'FORBIDDEN' },
    );
  }
  await assert.rejects(app.previewTemplateImport({ ...engineer, objectId: 'o3', files }), {
    code: 'NOT_FOUND',
  });
  await assert.rejects(
    app.previewTemplateImport({ role: 'engineer', actorId: 'nobody', objectId: 'o1', files }),
    { code: 'UNAUTHENTICATED' },
  );
  assert.equal(JSON.stringify(box.state), before);
});

test('квартиры версии: фактическое назначение, комплект и отгрузка (proto showApplied)', async () => {
  const { box, app } = api();
  const list = await app.listTemplateFamilies(engineer);
  const version = list.families.flatMap((f) => f.versions).find((v) => v.appliedCount > 0);
  const t = box.state.templates.find((item) => item.id === version.id);
  const applied = await app.getTemplateAppliedApartments({ ...engineer, templateId: t.id });
  assert.equal(applied.title, APPLIED_TEXTS.title(t.name, t.version));
  assert.equal(applied.intro, APPLIED_TEXTS.intro(version.appliedCount));
  assert.deepEqual(applied.columns, ['Квартира', 'Комплект', 'Отгрузка']);
  assert.deepEqual(
    applied.rows.map((row) => row.id),
    box.state.rows.filter((row) => row.obj === 'o1' && row.tpl === t.id).map((row) => row.id),
  );
  for (const row of applied.rows) {
    const source = box.state.rows.find((item) => item.id === row.id);
    assert.equal(
      row.deliveryLabel,
      source.resident ? 'У жителя' : source.shipped ? 'У застройщика' : 'Не отгружен',
    );
  }
  const other = box.state.templates.find((item) => item.obj !== 'o1');
  if (other)
    await assert.rejects(app.getTemplateAppliedApartments({ ...engineer, templateId: other.id }), {
      code: 'NOT_FOUND',
    });
});

test('чтение квартир версии использует область видимости списка шаблонов и не меняет данные', async () => {
  const { box, app } = api();
  box.state.objects.push({ id: 'outside', name: 'Другой объект', type: 'apt' });
  const before = structuredClone(box.state);
  for (const actor of [engineer, admin, rp]) {
    for (const objectId of ['o1', 'o2']) {
      const { families } = await app.listTemplateFamilies({ ...actor, objectId });
      for (const version of families.flatMap((f) => f.versions)) {
        assert.ok(version.allowedActions.includes('showApplied'));
        const result = await app.getTemplateAppliedApartments({
          ...actor,
          objectId,
          templateId: version.id,
        });
        assert.equal(result.templateId, version.id);
        assert.equal(result.rows.length, version.appliedCount);
        assert.deepEqual(
          result.rows.map((row) => row.id),
          before.rows
            .filter((row) => row.obj === objectId && row.tpl === version.id)
            .map((row) => row.id),
        );
      }
    }
    await assert.rejects(
      app.getTemplateAppliedApartments({ ...actor, objectId: 'outside', templateId: 'tA1' }),
      { code: 'NOT_FOUND', reason: 'OBJECT_NOT_FOUND' },
    );
    await assert.rejects(
      app.getTemplateAppliedApartments({ ...actor, objectId: 'o2', templateId: 'tA1' }),
      { code: 'NOT_FOUND', reason: 'TEMPLATE_NOT_FOUND' },
    );
  }
  for (const [role, actorId] of [
    ['tech', 'u-tech'],
    ['dev', 'u-dev'],
    ['manager', 'u-man'],
  ]) {
    await assert.rejects(
      app.getTemplateAppliedApartments({ role, actorId, objectId: 'o1', templateId: 'tA1' }),
      { code: 'FORBIDDEN', reason: 'TEMPLATES_READ_DENIED' },
    );
  }
  assert.deepEqual(box.state, before);
});

test('контракт: маршруты и описание операций импорта и квартир версии', () => {
  for (const id of [
    'previewTemplateImport',
    'commitTemplateImport',
    'getTemplateAppliedApartments',
  ]) {
    assert.ok(templateApplicationRoutes[id], id);
    const op = templateOperations.find((item) => item.operationId === id);
    assert.ok(op, id);
    assert.equal(op.path, templateApplicationRoutes[id]);
    assert.deepEqual(
      op.roles,
      id === 'getTemplateAppliedApartments'
        ? templateOperations.find((item) => item.operationId === 'listTemplateFamilies').roles
        : ['engineer'],
    );
  }
});

test('дубликат шаблона с устройствами сохраняется редактором (коды закреплены за семейством)', async () => {
  const { app } = api();
  const imported = await app.commitTemplateImport({
    ...engineer,
    files: [file('hall.json')],
    selected: [0],
    expectedRevision: await revision(app),
  });
  const list = await app.listTemplateFamilies(engineer);
  const family = list.families.find((f) => f.familyId === imported.created[0].templateId);
  const copy = await app.duplicateTemplateFamily({
    ...engineer,
    familyId: family.familyId,
    sourceTemplateId: family.duplicateSource.templateId,
    name: 'Копия импорта',
    expectedRevision: list.revision,
  });
  const client = createTemplateEditorApplicationClient(app, () => ({
    role: engineer.role,
    actorId: engineer.actorId,
  }));
  const session = createEditorSession({ api: client, objectId: 'o1', templateId: copy.templateId });
  await session.load();
  session.addRoom('Кухня');
  const saved = await session.save();
  assert.equal(saved.ok, true, JSON.stringify(session.state.toast));
});
