// Швы редактора и области templates (proto showVersionReport / versionDecisions 8.12).
import assert from 'node:assert/strict';
import test from 'node:test';
import { createTemplateMethods } from './application-methods.mjs';
import { createTemplateEditorMethods } from '../template_editor/application-methods.mjs';
import { templatesState } from './fixtures/templates-state.mjs';
import { readFileSync } from 'node:fs';

class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const engineer = { role: 'engineer', actorId: 'u-eng', objectId: 'o1' };
const admin = { role: 'admin', actorId: 'u-adm', objectId: 'o1' };

function api(state = templatesState()) {
  const box = { state, saves: 0 };
  const deps = {
    read: () => structuredClone(box.state),
    save: (next) => {
      box.saves += 1;
      box.state = next;
    },
    ApiError,
    now: () => '2026-02-01T10:00:00.000Z',
  };
  return { box, app: { ...createTemplateMethods(deps), ...createTemplateEditorMethods(deps) } };
}
const revision = async (app) => (await app.listTemplateFamilies(engineer)).revision;

async function draftV3() {
  const { box, app } = api();
  const { templateId } = await app.createTemplateVersion({
    ...engineer,
    templateId: 'tA2',
    expectedRevision: await revision(app),
  });
  const view = await app.getTemplateEditor({ ...engineer, templateId });
  return { box, app, templateId, view };
}

test('«Отчёт изменений» черновика: живая модель без сохранения, revision и состояние не меняются', async () => {
  const { box, app, templateId, view } = await draftV3();
  assert.equal(view.mode, 'edit');
  assert.equal(view.capabilities.versionReport, true);
  const saved = await app.getTemplateVersionReport({ ...engineer, templateId });
  const live = structuredClone(view.template);
  live.rooms = [...(live.rooms || []), { id: 'r-live', name: 'Гардеробная' }];
  live.description = 'Несохранённый текст';
  const before = structuredClone(box.state);
  const savesBefore = box.saves;
  const report = await app.getTemplateVersionReport({ ...admin, templateId, draft: live });
  assert.deepEqual(box.state, before, 'состояние не изменилось');
  assert.equal(box.saves, savesBefore, 'save не вызывался');
  assert.equal(report.revision, saved.revision, 'revision та же');
  assert.equal(report.title, saved.title, 'заголовок по сохранённой версии, как в proto (t.name)');
  assert.equal(report.reason, 'Обоснование выпуска: Заполняется при публикации');
  const types = report.rows.map((row) => row.type);
  assert.ok(types.includes('Описание'), JSON.stringify(report.rows));
  assert.ok(report.rows.length > saved.rows.length, 'живые изменения попали в отчёт');
  // Служебные поля версии клиент подменить не может.
  const forged = await app.getTemplateVersionReport({
    ...admin,
    templateId,
    draft: { ...live, version: 1, baseSnapshot: null, reason: 'подмена', published: true },
  });
  assert.deepEqual(forged, report);
  await assert.rejects(
    app.getTemplateVersionReport({ ...admin, templateId, draft: { ...live, id: 'tA1' } }),
    (error) => error.code === 'VALIDATION',
  );
  await assert.rejects(
    app.getTemplateVersionReport({ ...admin, templateId, draft: { ...live, rooms: 'x' } }),
    (error) => error.code === 'VALIDATION',
  );
});

test('опубликованная версия: draft игнорируется, отчёт – сохранённый changeReport', async () => {
  const { box, app } = api();
  const plain = await app.getTemplateVersionReport({ ...admin, templateId: 'tA2' });
  const before = structuredClone(box.state);
  const withDraft = await app.getTemplateVersionReport({
    ...admin,
    templateId: 'tA2',
    draft: { id: 'tA2', rooms: [], positions: [], description: 'подмена' },
  });
  assert.deepEqual(withDraft, plain);
  assert.deepEqual(box.state, before);
});

test('«Решения по квартирам» в редакторе: только template_assign и есть решения, не в черновике', async () => {
  const { app, templateId } = await draftV3();
  const eng = await app.getTemplateEditor({ ...engineer, templateId: 'tA2' });
  assert.equal(eng.mode, 'view');
  assert.equal(eng.capabilities.versionDecisions, true);
  const adm = await app.getTemplateEditor({ ...admin, templateId: 'tA2' });
  assert.equal(adm.capabilities.versionDecisions, false, 'admin только читает');
  assert.equal(adm.capabilities.versionReport, true, 'отчёт – любому читающему');
  const old = await app.getTemplateEditor({ ...engineer, templateId: 'tA1' });
  assert.equal(old.capabilities.versionDecisions, false, 'не последняя опубликованная');
  const draft = await app.getTemplateEditor({ ...engineer, templateId });
  assert.equal(draft.capabilities.versionDecisions, false);
  const section = readFileSync(new URL('./TemplatesSection.jsx', import.meta.url), 'utf8');
  assert.match(section, /EDITOR_ACTIONS = Object\.freeze\(\[[^\]]*'report'[^\]]*'decisions'/);
});

test('«Решения по квартирам» исчезает, когда решать нечего', async () => {
  const { box, app } = api();
  const list = await app.getTemplateVersionDecisions({ ...engineer, templateId: 'tA2' });
  for (const row of list.rows) {
    box.state.rows.find((item) => item.id === row.id).versionDecisions = [
      { family: 'fA', version: 2, choice: 'keep', reason: 'Согласовано' },
    ];
  }
  const view = await app.getTemplateEditor({ ...engineer, templateId: 'tA2' });
  assert.equal(view.capabilities.versionDecisions, false);
});
