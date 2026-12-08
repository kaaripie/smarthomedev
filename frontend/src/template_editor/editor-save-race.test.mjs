// Правка во время незавершённого сохранения (выбор файла плана, пин и т. п.) не теряется:
// ответ сохранения не перезаписывает более поздний черновик и не снимает признак изменений.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createTemplateMethods } from '../templates/application-methods.mjs';
import {
  createTemplateEditorApplicationClient,
  createTemplateEditorMethods,
} from './application-methods.mjs';
import { createEditorSession } from './editor-session.mjs';
import { templatesState } from '../templates/fixtures/templates-state.mjs';

class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const engineer = { role: 'engineer', actorId: 'u-eng', objectId: 'o1' };
const PLAN_A = 'data:image/png;base64,QUFBQQ==';
const PLAN_B = 'data:image/png;base64,QkJCQg==';

async function slowSession() {
  const box = { state: templatesState() };
  const deps = {
    read: () => structuredClone(box.state),
    save: (next) => (box.state = next),
    ApiError,
    now: () => '2026-02-01T10:00:00.000Z',
  };
  const app = { ...createTemplateMethods(deps), ...createTemplateEditorMethods(deps) };
  const { revision } = await app.listTemplateFamilies(engineer);
  const { templateId } = await app.createTemplate({
    ...engineer,
    name: 'Студия',
    expectedRevision: revision,
  });
  const client = createTemplateEditorApplicationClient(app, () => engineer);
  const gates = [];
  const api = {
    ...client,
    async saveDraft(input) {
      await new Promise((resolve) => gates.push(resolve));
      return client.saveDraft(input);
    },
  };
  const session = createEditorSession({ api, objectId: 'o1', templateId });
  await session.load();
  const stored = () => box.state.templates.find((t) => t.id === templateId);
  return { session, gates, stored };
}

test('план, выбранный во время сохранения, остаётся в черновике и помечен несохранённым', async () => {
  const { session, gates, stored } = await slowSession();
  session.setPlanImage(PLAN_A);
  const pending = session.save();
  assert.equal(session.state.busy, true);
  session.setPlanImage(PLAN_B);
  gates.shift()();
  assert.equal((await pending).ok, true);
  assert.equal(stored().image, PLAN_A, 'на сервер ушло то, что было на момент сохранения');
  assert.equal(session.state.draft.image, PLAN_B, 'поздняя правка не затёрта ответом');
  assert.equal(session.state.dirty, true, 'поздняя правка остаётся несохранённой');
  assert.equal(session.state.busy, false);
  // Повторное сохранение идёт на новой ревизии и доносит позднюю правку.
  const again = session.save();
  gates.shift()();
  assert.equal((await again).ok, true);
  assert.equal(stored().image, PLAN_B);
  assert.deepEqual([session.state.draft.image, session.state.dirty], [PLAN_B, false]);
});

test('публикация не продолжается со старым планом, пока не сохранён новый', async () => {
  const { session, gates, stored } = await slowSession();
  session.setPlanImage(PLAN_A);
  const first = session.preparePublish();
  session.setPlanImage(PLAN_B);
  gates.shift()();
  assert.equal(await first, false);
  assert.equal(stored().image, PLAN_A);
  const retry = session.preparePublish();
  gates.shift()();
  assert.equal(await retry, true);
  assert.equal(stored().image, PLAN_B);
});

test('без правок во время запроса поведение сохранения прежнее', async () => {
  const { session, gates, stored } = await slowSession();
  session.setPlanImage(PLAN_A);
  const pending = session.save();
  assert.deepEqual(await Promise.race([pending, Promise.resolve('wait')]), 'wait');
  assert.deepEqual((await session.save()).ok, false, 'второе сохранение во время первого — отказ');
  gates.shift()();
  assert.equal((await pending).ok, true);
  assert.deepEqual(
    [stored().image, session.state.draft.image, session.state.dirty],
    [PLAN_A, PLAN_A, false],
  );
});
