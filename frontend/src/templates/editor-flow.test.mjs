import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteDraftTexts, previousPublished } from './editor-flow.mjs';
import { createTemplateMethods } from './application-methods.mjs';
import { createTemplateEditorMethods } from '../template_editor/application-methods.mjs';
import { leaveConfirmed, setLeaveGuard } from '../leave-guard.mjs';
import { templatesState } from './fixtures/templates-state.mjs';

class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const engineer = { role: 'engineer', actorId: 'u-eng', objectId: 'o1' };

function api(state = templatesState()) {
  const box = { state };
  const deps = {
    read: () => structuredClone(box.state),
    save: (next) => (box.state = next),
    ApiError,
  };
  return { box, list: createTemplateMethods(deps), editor: createTemplateEditorMethods(deps) };
}

test('удаление черновика из редактора: тексты 8.12 с предыдущей опубликованной и без неё', async () => {
  const { list } = api();
  const dto = await list.listTemplateFamilies(engineer);
  const draftOnly = previousPublished(dto, 'tD1');
  assert.equal(draftOnly.previous, null);
  assert.deepEqual(deleteDraftTexts({ ...draftOnly, dirty: true }), [
    `Удалить черновик «${draftOnly.family.name}», v1 вместе с несохранёнными изменениями?`,
    'У этого шаблона ещё нет опубликованной версии. Черновик будет удалён, откроется список шаблонов.',
  ]);
  const created = await list.createTemplateVersion({
    ...engineer,
    templateId: 'tA2',
    expectedRevision: dto.revision,
  });
  const after = await list.listTemplateFamilies(engineer);
  const found = previousPublished(after, created.openTemplateId);
  assert.equal(found.previous.id, 'tA2');
  assert.equal(
    deleteDraftTexts({ ...found, dirty: false })[1],
    'Откроется опубликованная версия v2. Она и назначения квартир останутся без изменений.',
  );
  const removed = await list.deleteTemplateVersion({
    ...engineer,
    templateId: created.openTemplateId,
    origin: 'editor',
    expectedRevision: after.revision,
  });
  assert.equal(removed.openTemplateId, 'tA2');
  assert.equal(removed.draftMessage, 'Черновик удалён. Открыта опубликованная версия v2');
});

test('«Новая версия шаблона» из редактора: семейство по открытой версии, черновик не дублируется', async () => {
  const { list } = api();
  const dto = await list.listTemplateFamilies(engineer);
  const first = await list.createTemplateVersion({
    ...engineer,
    templateId: 'tA1',
    expectedRevision: dto.revision,
  });
  const again = await list.createTemplateVersion({
    ...engineer,
    templateId: 'tA2',
    expectedRevision: first.revision,
  });
  assert.equal(again.openTemplateId, first.openTemplateId);
  assert.equal(again.existingDraft, true);
  await assert.rejects(
    list.createTemplateVersion({
      ...engineer,
      templateId: 'nope',
      expectedRevision: again.revision,
    }),
    (error) => error.code === 'NOT_FOUND',
  );
});

test('редактор: актор только из учётной записи, роль без людей не получает доступа', async () => {
  const { editor } = api();
  const view = await editor.getTemplateEditor({ ...engineer, templateId: 'tD1' });
  assert.equal(view.mode, 'edit');
  for (const input of [
    { role: 'engineer', objectId: 'o1' },
    { role: 'engineer', actorId: 'engineer', objectId: 'o1' },
    { role: 'admin', actorId: 'u-eng', objectId: 'o1' },
  ]) {
    await assert.rejects(
      editor.getTemplateEditor({ ...input, templateId: 'tD1' }),
      (error) => error.code === 'UNAUTHENTICATED',
    );
  }
});

test('единый вопрос о несохранённых изменениях', () => {
  assert.equal(
    leaveConfirmed(() => false),
    true,
  );
  const release = setLeaveGuard(() => 'Покинуть?');
  const asked = [];
  assert.equal(
    leaveConfirmed((text) => asked.push(text) && false),
    false,
  );
  assert.deepEqual(asked, ['Покинуть?']);
  release();
  assert.equal(
    leaveConfirmed(() => false),
    true,
  );
});

test('сохранение черновика заново проверяет права: деактивация и снятие объекта', async () => {
  const { box, editor } = api();
  const view = await editor.getTemplateEditor({ ...engineer, templateId: 'tD1' });
  const save = () =>
    editor.saveTemplateDraft({
      ...engineer,
      templateId: 'tD1',
      template: view.template,
      expectedRevision: view.revision,
    });
  const person = () => box.state.people.find((item) => item.id === 'u-eng');
  person().objects = ['o2'];
  await assert.rejects(save(), (error) => error.code === 'NOT_FOUND');
  person().objects = ['o1', 'o2'];
  person().active = false;
  await assert.rejects(save(), (error) => error.code === 'FORBIDDEN');
  person().active = true;
  person().roles = ['admin', 'engineer'].filter((role) => role === 'admin');
  await assert.rejects(save(), (error) => error.code === 'UNAUTHENTICATED');
});
