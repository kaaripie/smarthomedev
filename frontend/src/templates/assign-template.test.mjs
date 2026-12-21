// Назначение шаблона квартире: три входа UI на одной команде previewAssignment → assign
// (kind 'template') и необязательный templateId в createApartment; возврат семейства из архива.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApplicationApi } from '../demo/application-api.ts';
import { createDemoStore } from '../api/demo.ts';
import {
  apartmentsWithoutTemplate,
  assignableTemplates,
  latestPublishedTemplates,
  templateChoices,
  withAssignedTemplate,
  withoutTemplate,
} from './assignment.ts';
import { TEMPLATE_COMMAND_TEXTS } from './commands.ts';

function demo() {
  const map = new Map();
  const storage = { getItem: (k) => map.get(k) || null, setItem: (k, v) => map.set(k, v) };
  return { api: createDemoApplicationApi(storage), store: createDemoStore(storage) };
}

async function addApartment(api, number, extra = {}) {
  const { externalId, revision } = await api.suggestApartmentExternalId({ objectId: 'o1' });
  return api.createApartment({
    objectId: 'o1',
    number,
    floor: '6',
    section: '1',
    extra: '',
    externalId,
    expectedRevision: revision,
    ...extra,
  });
}

test('Правила назначения: последняя опубликованная версия, архив и чужой объект недоступны', () => {
  const t = (id, family, version, extra = {}) => ({
    id,
    obj: 'o1',
    family,
    version,
    name: family === 'f1' ? 'Однокомнатная' : 'Студия',
    published: true,
    ...extra,
  });
  const state = {
    templates: [
      t('v1', 'f1', 1),
      t('v2', 'f1', 2),
      t('v3', 'f1', 3, { published: false }),
      t('s1', 'f2', 1),
      t('x1', 'f3', 1, { obj: 'o2' }),
    ],
    templateFamilies: { 'o1:f2': { archived: true } },
  };
  assert.deepEqual(
    latestPublishedTemplates(state).map((x) => [x.id, Boolean(x.archived)]),
    [
      ['v2', false],
      ['s1', true],
      ['x1', false],
    ],
  );
  assert.deepEqual(
    assignableTemplates(state, 'o1').map((x) => x.id),
    ['v2'],
  );
  // Р-133: назначается шаблон, а не версия – в выборе только имя.
  assert.deepEqual(templateChoices(latestPublishedTemplates(state)), [
    { value: 'v2', label: 'Однокомнатная' },
    { value: 'x1', label: 'Студия' },
  ]);
  const row = { id: 'a', number: '7', started: true, paused: true };
  const assigned = withAssignedTemplate(row, state.templates[1]);
  assert.equal(assigned.tpl, 'v2');
  assert.equal(assigned.version, 2);
  assert.equal(assigned.started, false);
  assert.notEqual(assigned.snapshot, state.templates[1]);
  assert.deepEqual(assigned.snapshot, state.templates[1]);
});

test('Квартиры без шаблона: жилые, отгруженные и с шаблоном не попадают в список', () => {
  const rows = [
    { id: 'b', number: '12' },
    { id: 'a', number: '2' },
    { id: 'c', number: '3', tpl: 't1', version: 1, snapshot: { id: 't1' } },
    { id: 'd', number: '4', resident: true },
    { id: 'e', number: '5', shipped: true },
  ];
  assert.equal(withoutTemplate(rows[0]), true);
  assert.equal(withoutTemplate(rows[2]), false);
  assert.deepEqual(
    apartmentsWithoutTemplate(rows).map((r) => r.number),
    ['2', '12'],
  );
});

test('«Добавить квартиру» с шаблоном: создание и назначение одной записью, шаблон необязателен', async () => {
  const { api, store } = demo();
  await api.switchDemoAccount({ actorId: 'engineer' });
  const plain = await addApartment(api, '601');
  assert.equal('templateId' in plain.apartment, false);
  assert.equal(store.read().rows.find((r) => r.number === '601').tpl, undefined);

  const before = store.read().revision;
  const added = await addApartment(api, '602', { templateId: 't2' });
  assert.equal(added.apartment.templateId, 't2');
  assert.match(added.message, /Квартира 602 добавлена/);
  assert.match(added.message, /Двухкомнатная/);
  const row = store.read().rows.find((r) => r.number === '602');
  assert.equal(row.tpl, 't2');
  assert.equal(row.version, 1);
  assert.equal(row.snapshot.id, 't2');
  assert.equal(store.read().revision, before + 1);

  await assert.rejects(addApartment(api, '603', { templateId: 'нет' }), {
    code: 'VALIDATION',
  });
  assert.equal(
    store.read().rows.some((r) => r.number === '603'),
    false,
  );
});

test('«Добавить квартиру»: архивный шаблон не назначается, квартира не создаётся', async () => {
  const { api, store } = demo();
  await api.switchDemoAccount({ actorId: 'engineer' });
  const state = store.read();
  await api.archiveTemplateFamily({
    objectId: 'o1',
    familyId: 't2',
    expectedRevision: state.revision,
  });
  await assert.rejects(addApartment(api, '604', { templateId: 't2' }), { code: 'VALIDATION' });
  assert.equal(
    store.read().rows.some((r) => r.number === '604'),
    false,
  );
});

test('Карточка квартиры без шаблона: предпросмотр и назначение одной квартире', async () => {
  const { api, store } = demo();
  await api.switchDemoAccount({ actorId: 'engineer' });
  const registry = await api.getRegistry({ objectId: 'o1' });
  assert.equal(registry.capabilities.engineer.template, true);
  const a1 = registry.rows.find((r) => r.id === 'a1');
  assert.equal(withoutTemplate(a1), true);
  const preview = await api.previewAssignment({
    objectId: 'o1',
    kind: 'template',
    ids: ['a1'],
    targetId: 't1',
  });
  assert.equal(preview.items[0].eligible, true);
  await api.assign({
    objectId: 'o1',
    kind: 'template',
    ids: ['a1'],
    targetId: 't1',
    expectedRevision: registry.revision,
  });
  const row = store.read().rows.find((r) => r.id === 'a1');
  assert.equal(row.tpl, 't1');
  assert.equal(row.version, 2);
  // Р-106: назначает администратор или инженер; РП интегратора – нет.
  for (const [actorId, allowed] of [
    ['admin', true],
    ['rp', false],
  ]) {
    await api.switchDemoAccount({ actorId });
    const view = await api.getRegistry({ objectId: 'o1' });
    assert.equal(view.capabilities[actorId]?.template ?? false, allowed, actorId);
  }
});

test('Редактор: «Назначить квартирам» – только опубликованная последняя версия и право назначения', async () => {
  const { api, store } = demo();
  await api.switchDemoAccount({ actorId: 'engineer' });
  const editor = (templateId) => api.getTemplateEditor({ objectId: 'o1', templateId });
  assert.equal((await editor('t1')).capabilities.assignApartments, true);
  assert.equal((await editor('t2')).capabilities.assignApartments, true);

  // Черновик новой версии не назначается; опубликованная v2 остаётся целью назначения.
  const draft = await api.createTemplateVersion({
    objectId: 'o1',
    templateId: 't1',
    expectedRevision: store.read().revision,
  });
  const draftId = draft.templateId || draft.id;
  assert.equal((await editor(draftId)).capabilities.assignApartments, false);
  assert.equal((await editor('t1')).capabilities.assignApartments, true);

  // Р-106: администратор назначает и из редактора (только чтение); РП интегратора – нет.
  for (const [actorId, allowed] of [
    ['admin', true],
    ['rp', false],
  ]) {
    await api.switchDemoAccount({ actorId });
    assert.equal((await editor('t1')).capabilities.assignApartments, allowed, actorId);
  }

  await api.switchDemoAccount({ actorId: 'engineer' });
  await api.archiveTemplateFamily({
    objectId: 'o1',
    familyId: 't2',
    expectedRevision: store.read().revision,
  });
  assert.equal((await editor('t2')).capabilities.assignApartments, false);
});

test('Редактор: «Выбрать все» назначает шаблон всем квартирам объекта без шаблона', async () => {
  const { api, store } = demo();
  await api.switchDemoAccount({ actorId: 'engineer' });
  await addApartment(api, '601');
  await addApartment(api, '602');
  const registry = await api.getRegistry({ objectId: 'o1' });
  const ids = apartmentsWithoutTemplate(registry.rows).map((r) => r.id);
  assert.deepEqual(
    apartmentsWithoutTemplate(registry.rows).map((r) => r.number),
    ['101', '601', '602'],
  );
  const preview = await api.previewAssignment({
    objectId: 'o1',
    kind: 'template',
    ids,
    targetId: 't2',
  });
  assert.equal(
    preview.items.every((item) => item.eligible),
    true,
  );
  await api.assign({
    objectId: 'o1',
    kind: 'template',
    ids,
    targetId: 't2',
    expectedRevision: preview.revision ?? registry.revision,
  });
  const after = store.read().rows;
  for (const id of ids) assert.equal(after.find((r) => r.id === id).tpl, 't2');
  assert.deepEqual(apartmentsWithoutTemplate(after), []);
});

test('Возврат из архива: то же право, ревизия, идемпотентность и снова доступное назначение', async () => {
  const { api, store } = demo();
  const list = () => api.listTemplateFamilies({ objectId: 'o1' });
  const family = (r) => r.families.find((f) => f.familyId === 't1');
  await api.switchDemoAccount({ actorId: 'engineer' });
  const archived = await api.archiveTemplateFamily({
    objectId: 'o1',
    familyId: 't1',
    expectedRevision: store.read().revision,
  });
  assert.equal(family(await list()).allowedActions.includes('restore'), true);
  assert.equal(family(await list()).allowedActions.includes('archive'), false);

  const args = { objectId: 'o1', familyId: 't1', expectedRevision: archived.revision };
  await api.switchDemoAccount({ actorId: 'rp' });
  await assert.rejects(api.restoreTemplateFamily(args), { code: 'FORBIDDEN' });
  await api.switchDemoAccount({ actorId: 'engineer' });
  await assert.rejects(api.restoreTemplateFamily({ ...args, expectedRevision: -1 }), {
    code: 'CONFLICT',
  });
  await assert.rejects(api.restoreTemplateFamily({ ...args, familyId: 'нет' }), {
    code: 'NOT_FOUND',
  });

  const rowsBefore = store.read().rows;
  const restored = await api.restoreTemplateFamily(args);
  assert.equal(restored.changed, true);
  assert.equal(restored.message, TEMPLATE_COMMAND_TEXTS.restored('Однокомнатная'));
  const view = family(await list());
  assert.equal(view.archived, false);
  assert.equal(view.allowedActions.includes('archive'), true);
  assert.equal(view.allowedActions.includes('restore'), false);
  // Квартиры не меняются: возврат влияет только на новые назначения.
  for (const row of rowsBefore)
    assert.deepEqual(store.read().rows.find((r) => r.id === row.id).snapshot, row.snapshot);
  assert.equal(
    store
      .read()
      .audit.some((a) =>
        /Возвращён из архива шаблон Однокомнатная/.test(a.text || a.action || JSON.stringify(a)),
      ),
    true,
  );

  const again = await api.restoreTemplateFamily({ ...args, expectedRevision: restored.revision });
  assert.equal(again.changed, false);
  assert.equal(store.read().revision, restored.revision);

  const registry = await api.getRegistry({ objectId: 'o1' });
  assert.equal(registry.templates.find((t) => t.id === 't1').archived, undefined);
  await api.assign({
    objectId: 'o1',
    kind: 'template',
    ids: ['a1'],
    targetId: 't1',
    expectedRevision: registry.revision,
  });
  assert.equal(store.read().rows.find((r) => r.id === 'a1').tpl, 't1');
});

test('Архивное семейство: «Новая версия» запрещена до возврата из архива', async () => {
  const { api, store } = demo();
  await api.switchDemoAccount({ actorId: 'engineer' });
  const family = async () =>
    (await api.listTemplateFamilies({ objectId: 'o1' })).families.find((f) => f.familyId === 't2');
  assert.equal((await family()).blockers.newVersion, undefined);
  const archived = await api.archiveTemplateFamily({
    objectId: 'o1',
    familyId: 't2',
    expectedRevision: store.read().revision,
  });
  assert.deepEqual((await family()).blockers.newVersion, {
    reason: 'FAMILY_ARCHIVED',
    message: 'Сначала верните шаблон из архива',
  });
  assert.equal(
    (await api.getTemplateEditor({ objectId: 'o1', templateId: 't2' })).capabilities.newVersion,
    false,
  );
  await assert.rejects(
    api.createTemplateVersion({
      objectId: 'o1',
      familyId: 't2',
      expectedRevision: archived.revision,
    }),
    { code: 'CONFLICT', reason: 'FAMILY_ARCHIVED' },
  );
  assert.equal(store.read().templates.filter((t) => t.family === 't2').length, 1);
  assert.equal(store.read().revision, archived.revision);

  const restored = await api.restoreTemplateFamily({
    objectId: 'o1',
    familyId: 't2',
    expectedRevision: archived.revision,
  });
  assert.equal((await family()).blockers.newVersion, undefined);
  const draft = await api.createTemplateVersion({
    objectId: 'o1',
    familyId: 't2',
    expectedRevision: restored.revision,
  });
  assert.equal(draft.changed, true);
});
