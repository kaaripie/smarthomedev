// Швы редактора и области templates (proto showVersionReport 8.12) и блокировка черновика (Р-133).
import assert from 'node:assert/strict';
import test from 'node:test';
import { createTemplateMethods } from './application-methods.ts';
import { createTemplateEditorMethods } from '../template_editor/application-methods.ts';
import { templatesState } from './fixtures/templates-state.ts';
import { readFileSync } from 'node:fs';

class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const engineer = { role: 'engineer', actorId: 'u-eng', objectId: 'o1' };
const admin = { role: 'admin', actorId: 'u-adm', objectId: 'o1' };
const rp = { role: 'rp', actorId: 'u-rp', objectId: 'o1' };

function api(state = templatesState()) {
  const box = { state, saves: 0, now: '2026-02-01T10:00:00.000Z' };
  const deps = {
    read: () => structuredClone(box.state),
    save: (next) => {
      box.saves += 1;
      box.state = next;
    },
    ApiError,
    now: () => box.now,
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

const engineer2 = { role: 'engineer', actorId: 'u-eng2', objectId: 'o1' };
const addEngineer2 = (box) =>
  box.state.people.push({
    id: 'u-eng2',
    name: 'Инженер Второй',
    email: 'engineer2@demo.invalid',
    roles: ['engineer'],
    objects: ['o1'],
    active: true,
  });
const later = (box, minutes) => {
  box.now = new Date(Date.parse(box.now) + minutes * 60 * 1000).toISOString();
};
async function freshDraft() {
  const { box, app } = api();
  const { templateId } = await app.createTemplate({
    ...engineer,
    name: 'Студия',
    expectedRevision: await revision(app),
  });
  return { box, app, templateId };
}
const rejectsWith = (promise, code, reason) =>
  assert.rejects(promise, (error) => error.code === code && error.reason === reason);

test('Р-133: черновик правит один инженер, второй видит «Редактирует <ФИО>» и только читает', async () => {
  const { box, app, templateId } = await freshDraft();
  addEngineer2(box);
  const own = await app.openTemplateEditor({ ...engineer, templateId });
  assert.equal(own.mode, 'edit');
  assert.deepEqual(own.lock, {
    holderId: 'u-eng',
    holderName: 'Инженер Демо',
    since: box.now,
    own: true,
  });
  const other = await app.openTemplateEditor({ ...engineer2, templateId });
  assert.equal(other.mode, 'view');
  assert.deepEqual([other.lock.holderName, other.lock.own], ['Инженер Демо', false]);
  assert.equal(other.capabilities.releaseLock, false);
  assert.equal(box.state.templateLocks[templateId].by, 'u-eng', 'второй не перехватывает');
  const before = structuredClone(box.state);
  await rejectsWith(
    app.saveTemplateDraft({ ...engineer2, templateId, template: other.template }),
    'CONFLICT',
    'TEMPLATE_LOCKED',
  );
  await rejectsWith(
    app.releaseTemplateEditor({ ...engineer2, templateId }),
    'FORBIDDEN',
    'LOCK_RELEASE_DENIED',
  );
  assert.deepEqual(box.state, before, 'отказы без записи');
  // Держатель сохраняет без expectedRevision – конфликта ревизий нет.
  const saved = await app.saveTemplateDraft({ ...engineer, templateId, template: own.template });
  assert.equal(saved.mode, 'edit');
  // Выход из редактора снимает блокировку – второй инженер берёт её.
  await app.releaseTemplateEditor({ ...engineer, templateId });
  assert.equal(box.state.templateLocks?.[templateId], undefined);
  const next = await app.openTemplateEditor({ ...engineer2, templateId });
  assert.deepEqual(
    [next.mode, next.lock.own, next.lock.holderName],
    ['edit', true, 'Инженер Второй'],
  );
});

test('Р-133: блокировка истекает по таймауту, пульс продлевает только свою', async () => {
  const { box, app, templateId } = await freshDraft();
  addEngineer2(box);
  await app.openTemplateEditor({ ...engineer, templateId });
  later(box, 10);
  await app.openTemplateEditor({ ...engineer, templateId, renew: true });
  later(box, 10);
  const held = await app.openTemplateEditor({ ...engineer2, templateId });
  assert.equal(held.mode, 'view', 'пульс продлил блокировку держателя');
  later(box, 16);
  const free = await app.openTemplateEditor({ ...engineer2, templateId });
  assert.deepEqual([free.mode, free.lock.holderId], ['edit', 'u-eng2']);
  // Пульс прежнего держателя чужую блокировку не перехватывает.
  const stale = await app.openTemplateEditor({ ...engineer, templateId, renew: true });
  assert.deepEqual([stale.mode, stale.lock.holderId], ['view', 'u-eng2']);
});

test('Р-133: РП интегратора снимает чужую блокировку; пульс держателя её не возвращает', async () => {
  const { box, app, templateId } = await freshDraft();
  await app.openTemplateEditor({ ...engineer, templateId });
  const adm = await app.getTemplateEditor({ ...admin, templateId });
  assert.deepEqual(
    [adm.mode, adm.lock.holderName, adm.capabilities.releaseLock],
    ['view', 'Инженер Демо', false],
  );
  await assert.rejects(app.releaseTemplateEditor({ ...admin, templateId }), { code: 'FORBIDDEN' });
  const lead = await app.getTemplateEditor({ ...rp, templateId });
  assert.deepEqual([lead.mode, lead.capabilities.releaseLock], ['view', true]);
  const released = await app.releaseTemplateEditor({ ...rp, templateId });
  assert.equal(released.lock, null);
  assert.equal(box.state.templateLocks?.[templateId], undefined);
  assert.match(JSON.stringify(box.state.audit), /Снята блокировка черновика/);
  const renew = await app.openTemplateEditor({ ...engineer, templateId, renew: true });
  assert.equal(renew.lock, null, 'снятая блокировка пульсом не возвращается');
  // Повторное открытие редактора берёт блокировку заново.
  const reopened = await app.openTemplateEditor({ ...engineer, templateId });
  assert.equal(reopened.lock.own, true);
});

test('Р-133: публикация и удаление черновика снимают блокировку; у опубликованной её нет', async () => {
  const { box, app, templateId } = await freshDraft();
  await app.openTemplateEditor({ ...engineer, templateId });
  await app.deleteTemplateVersion({
    ...engineer,
    templateId,
    origin: 'editor',
    expectedRevision: await revision(app),
  });
  assert.equal(box.state.templateLocks?.[templateId], undefined);
  const published = await app.openTemplateEditor({ ...engineer, templateId: 'tA2' });
  assert.deepEqual([published.mode, published.lock], ['view', null]);
  assert.equal(box.state.templateLocks?.tA2, undefined);
  const section = readFileSync(new URL('./TemplatesSection.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(section, /'decisions'/);
});
