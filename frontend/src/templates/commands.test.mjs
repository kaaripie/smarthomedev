import assert from 'node:assert/strict';
import test from 'node:test';
import { templatesState } from './fixtures/templates-state.ts';
import { createTemplateMethods, templateApplicationRoutes } from './application-methods.ts';

class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function setup(mutate = () => {}) {
  let state = templatesState();
  mutate(state);
  let writes = 0;
  let clock = 0;
  const api = createTemplateMethods({
    read: () => structuredClone(state),
    save: (next) => {
      writes++;
      state = structuredClone(next);
    },
    ApiError,
    now: () => new Date(Date.UTC(2026, 1, 1, 9, clock++)).toISOString(),
  });
  const engineer = (extra) => ({
    role: 'engineer',
    actorId: 'u-eng',
    objectId: 'o1',
    expectedRevision: state.revision,
    ...extra,
  });
  return { api, engineer, state: () => state, writes: () => writes };
}

const fails = async (promise, code, reason, message) =>
  assert.rejects(promise, (error) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.code, code);
    if (reason) assert.equal(error.reason, reason);
    if (message) assert.equal(error.message, message);
    return true;
  });

test('маршруты HTTP: один маршрут на операцию, чтения – /queries/, команды – /commands/', () => {
  const queries = [
    'listTemplateFamilies',
    'previewTemplatePublish',
    'getTemplateVersionReport',
    'getTemplateVersionDecisions',
    'previewTemplateImport',
    'getTemplateAppliedApartments',
  ];
  assert.equal(templateApplicationRoutes.listTemplateFamilies, '/queries/template-families');
  const paths = Object.values(templateApplicationRoutes);
  assert.equal(new Set(paths).size, paths.length);
  for (const [name, path] of Object.entries(templateApplicationRoutes)) {
    assert.match(path, queries.includes(name) ? /^\/queries\// : /^\/commands\//);
  }
});

test('изменения – только инженер; admin, rp и tech получают FORBIDDEN без записи', async () => {
  const { api, engineer, writes } = setup();
  for (const [role, actorId] of [
    ['admin', 'u-adm'],
    ['rp', 'u-rp'],
    ['tech', 'u-tech'],
  ]) {
    await fails(
      api.createTemplate(engineer({ role, actorId, name: 'Новый' })),
      'FORBIDDEN',
      actorId === 'u-tech' ? 'TEMPLATES_READ_DENIED' : 'TEMPLATES_WRITE_DENIED',
    );
    await fails(
      api.deleteTemplateVersion(engineer({ role, actorId, templateId: 'tD1' })),
      'FORBIDDEN',
    );
  }
  assert.equal(writes(), 0);
});

test('устаревшая ревизия – CONFLICT без изменений; права проверяются раньше ревизии', async () => {
  const { api, engineer, writes } = setup();
  await fails(
    api.createTemplate(engineer({ name: 'Новый', expectedRevision: 1 })),
    'CONFLICT',
    'REVISION_MISMATCH',
    'Данные изменились. Обновите список и повторите действие.',
  );
  await fails(
    api.createTemplate(engineer({ role: 'admin', actorId: 'u-adm', expectedRevision: 1 })),
    'FORBIDDEN',
  );
  assert.equal(writes(), 0);
});

test('«Новый шаблон»: черновик v1 отдельного семейства, атрибуция, аудит; пустое имя запрещено', async () => {
  const { api, engineer, state } = setup();
  await fails(
    api.createTemplate(engineer({ name: '   ' })),
    'VALIDATION',
    'NAME_REQUIRED',
    'Введите название',
  );
  await fails(
    api.createTemplate(engineer({ name: 'x'.repeat(161) })),
    'VALIDATION',
    'NAME_TOO_LONG',
    'Название не должно превышать 160 символов',
  );
  // Уникальность имени при создании, как в 8.12, не проверяется.
  const result = await api.createTemplate(engineer({ name: '  Шаблон A  ' }));
  assert.equal(result.revision, 8);
  const created = state().templates.find((item) => item.id === result.templateId);
  assert.equal(result.openTemplateId, created.id);
  assert.equal(created.family, created.id);
  assert.equal(created.name, 'Шаблон A');
  assert.equal(created.version, 1);
  assert.equal(created.published, false);
  assert.deepEqual(created.rooms, [{ id: 'r0', name: 'Без комнаты' }]);
  assert.equal(created.updatedByName, 'Инженер Демо');
  assert.equal(state().templateFamilies[`o1:${created.id}`].updatedBy, 'u-eng');
  assert.equal(state().audit[0].text, 'Создан шаблон Шаблон A');
  const list = await api.listTemplateFamilies({
    role: 'engineer',
    actorId: 'u-eng',
    objectId: 'o1',
  });
  assert.equal(list.families.at(-1).familyId, created.id);
  assert.equal(list.revision, 8);
});

test('«Новая версия»: копия последней опубликованной, номер не переиспользуется, черновик один', async () => {
  const { api, engineer, state } = setup();
  await fails(
    api.createTemplateVersion(engineer({ familyId: 'fD' })),
    'CONFLICT',
    'NO_PUBLISHED_VERSION',
  );
  await fails(
    api.createTemplateVersion(engineer({ familyId: 'nope' })),
    'NOT_FOUND',
    'TEMPLATE_FAMILY_NOT_FOUND',
  );
  const first = await api.createTemplateVersion(engineer({ familyId: 'fA' }));
  const draft = state().templates.find((item) => item.id === first.templateId);
  assert.equal(draft.version, 3);
  assert.equal(draft.published, false);
  assert.equal(draft.basePublishedId, 'tA2');
  assert.equal(draft.baseSnapshot.id, 'tA2');
  assert.equal(draft.reason, '');
  assert.equal(draft.publishedAt, undefined);
  assert.equal(state().audit[0].text, 'Явно создана v3 на основе v2');
  // Повторно – открывается существующий черновик, без записи.
  const again = await api.createTemplateVersion(engineer({ familyId: 'fA' }));
  assert.deepEqual(
    { id: again.templateId, existing: again.existingDraft, revision: again.revision },
    { id: draft.id, existing: true, revision: first.revision },
  );
  // Удалили черновик v3 – следующая версия v4.
  await api.deleteTemplateVersion(engineer({ templateId: draft.id }));
  const next = await api.createTemplateVersion(engineer({ familyId: 'fA' }));
  assert.equal(state().templates.find((item) => item.id === next.templateId).version, 4);
});

test('«Дублировать шаблон»: проверки имени и основы, копия без истории', async () => {
  const { api, engineer, state } = setup((s) => {
    s.templates.find((item) => item.id === 'tA2').positions[0].positionId = 'tA2:P1';
    s.templates.find((item) => item.id === 'tA2').changeReport = [{ type: 'add' }];
  });
  const input = (extra) => engineer({ familyId: 'fA', sourceTemplateId: 'tA2', ...extra });
  await fails(
    api.duplicateTemplateFamily(input({ sourceTemplateId: 'tA1', name: 'Копия' })),
    'CONFLICT',
    'SOURCE_CHANGED',
    'Состав версий изменился. Откройте дублирование заново',
  );
  await fails(
    api.duplicateTemplateFamily(input({ name: '' })),
    'VALIDATION',
    'NAME_REQUIRED',
    'Введите новое название',
  );
  await fails(
    api.duplicateTemplateFamily(input({ name: '  шаблон   b ' })),
    'CONFLICT',
    'NAME_TAKEN',
    'Выберите новое название: такое имя шаблона уже используется',
  );
  // Имя из другого объекта не мешает.
  const result = await api.duplicateTemplateFamily(input({ name: 'Примеры 2' }));
  assert.equal(result.message, 'Создан отдельный шаблон: Примеры 2 · v1, черновик');
  const copy = state().templates.find((item) => item.id === result.templateId);
  assert.equal(copy.family, copy.id);
  assert.equal(copy.version, 1);
  assert.equal(copy.published, false);
  assert.deepEqual(copy.duplicatedFrom, { id: 'tA2', family: 'fA', version: 2 });
  assert.equal(copy.changeReport, undefined);
  assert.equal(copy.positions[0].positionId, `${copy.id}:P1`);
  assert.equal(copy.positions.length, 5);
  assert.equal(state().audit[0].text, 'Дублирован шаблон Шаблон A v2 → Примеры 2 v1 (черновик)');
  // Черновик тоже может быть основой (последняя по номеру версия).
  const draftBased = await api.duplicateTemplateFamily(
    engineer({ familyId: 'fD', sourceTemplateId: 'tD1', name: 'Шаблон D2' }),
  );
  assert.ok(draftBased.templateId);
});

test('«Переименовать»: все версии, снимки квартир и работы; без изменений – без записи', async () => {
  const { api, engineer, state, writes } = setup((s) => {
    s.rows.find((row) => row.id === 'a09').changeWork = {
      kind: 'update',
      status: 'Назначена',
      source: { id: 'tA1', family: 'fA', name: 'Шаблон A' },
      target: { id: 'tA2', family: 'fA', name: 'Шаблон A' },
    };
  });
  await fails(
    api.renameTemplateFamily(engineer({ familyId: 'fA', name: ' ' })),
    'VALIDATION',
    'NAME_REQUIRED',
  );
  const same = await api.renameTemplateFamily(engineer({ familyId: 'fA', name: 'Шаблон A' }));
  assert.equal(same.changed, false);
  assert.equal(writes(), 0);
  // Уникальность при переименовании, как в 8.12, не проверяется.
  await api.renameTemplateFamily(engineer({ familyId: 'fA', name: 'Шаблон B' }));
  const s = state();
  assert.deepEqual(
    s.templates.filter((item) => item.family === 'fA').map((item) => item.name),
    ['Шаблон B', 'Шаблон B'],
  );
  assert.ok(
    s.templates.filter((item) => item.family === 'fA').every((item) => item.updatedBy === 'u-eng'),
  );
  assert.equal(s.rows.find((row) => row.id === 'a02').snapshot.name, 'Шаблон B');
  assert.equal(s.rows.find((row) => row.id === 'a03').snapshot.name, 'Шаблон B');
  assert.equal(s.rows.find((row) => row.id === 'a09').changeWork.target.name, 'Шаблон B');
  assert.equal(s.audit[0].text, 'Переименован шаблон: Шаблон B');
});

test('удаление версии и семейства: запрет при использовании, аудит 8.12', async () => {
  const { api, engineer, state } = setup();
  await fails(
    api.deleteTemplateVersion(engineer({ templateId: 'tA1' })),
    'CONFLICT',
    'VERSION_IN_USE',
    'Версия используется квартирой или незавершённой работой',
  );
  await fails(
    api.deleteTemplateFamily(engineer({ familyId: 'fA' })),
    'CONFLICT',
    'TEMPLATE_IN_USE',
    'Шаблон используется',
  );
  await fails(
    api.deleteTemplateVersion(engineer({ templateId: 'tY1' })),
    'NOT_FOUND',
    'TEMPLATE_NOT_FOUND',
  );
  const removed = await api.deleteTemplateVersion(engineer({ templateId: 'tD1' }));
  assert.equal(removed.openTemplateId, null);
  assert.equal(state().audit[0].text, 'Удалена версия Шаблон D • черновик v1');
  assert.ok(!state().templates.some((item) => item.id === 'tD1'));
  const family = await api.deleteTemplateFamily(engineer({ familyId: 'tX1' }));
  assert.deepEqual(family.removedTemplateIds, ['tX1']);
  assert.equal(state().audit[0].text, 'Удалён шаблон tX1');
});

test('«Удалить черновик» из редактора: только черновик, переход к опубликованной', async () => {
  const { api, engineer, state } = setup();
  await fails(
    api.deleteTemplateVersion(engineer({ templateId: 'tA2', origin: 'editor' })),
    'CONFLICT',
    'TEMPLATE_PUBLISHED',
  );
  const created = await api.createTemplateVersion(engineer({ familyId: 'fB' }));
  const result = await api.deleteTemplateVersion(
    engineer({ templateId: created.templateId, origin: 'editor' }),
  );
  assert.equal(result.openTemplateId, 'tB1');
  assert.equal(result.draftMessage, 'Черновик удалён. Открыта опубликованная версия v1');
  assert.equal(state().audit[0].text, 'Удалён черновик Шаблон B v2');
});

test('Р-107: удалить шаблон можно, только если он нигде не использован, иначе – только архив', async () => {
  const cases = [
    ['квартира на шаблоне', (s) => s.rows.push({ id: 'z1', number: 'z1', obj: 'o1', tpl: 'tX1' })],
    [
      'снимок у квартиры',
      (s) => s.rows.push({ id: 'z1', number: 'z1', obj: 'o1', snapshot: { id: 'tX1' } }),
    ],
    [
      'целевая версия незавершённой смены шаблона',
      (s) =>
        s.rows.push({
          id: 'z1',
          number: 'z1',
          obj: 'o1',
          tpl: 'tB1',
          changeWork: { status: 'В работе', source: { id: 'tB1' }, target: { id: 'tX1' } },
        }),
    ],
  ];
  for (const [label, mutate] of cases) {
    const { api, engineer, writes } = setup(mutate);
    const family = (await api.listTemplateFamilies(engineer({}))).families.find(
      (f) => f.familyId === 'tX1',
    );
    assert.equal(family.blockers.delete?.reason, 'TEMPLATE_IN_USE', label);
    await fails(
      api.deleteTemplateFamily(engineer({ familyId: 'tX1' })),
      'CONFLICT',
      'TEMPLATE_IN_USE',
    );
    await fails(
      api.deleteTemplateVersion(engineer({ templateId: 'tX1' })),
      'CONFLICT',
      'VERSION_IN_USE',
    );
    assert.equal(writes(), 0, label);
    const archived = await api.archiveTemplateFamily(engineer({ familyId: 'tX1' }));
    assert.equal(archived.changed, true, `${label}: архив доступен`);
  }
  // Завершённая смена шаблона версию больше не держит.
  const { api, engineer } = setup((s) =>
    s.rows.push({
      id: 'z1',
      number: 'z1',
      obj: 'o1',
      tpl: 'tB1',
      changeWork: { status: 'Завершена', source: { id: 'tB1' }, target: { id: 'tX1' } },
    }),
  );
  const removed = await api.deleteTemplateFamily(engineer({ familyId: 'tX1' }));
  assert.deepEqual(removed.removedTemplateIds, ['tX1']);
});
