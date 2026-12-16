import assert from 'node:assert/strict';
import test from 'node:test';
import { templatesState } from './fixtures/templates-state.ts';
import { createTemplateMethods, templatesActor, templatesView } from './application-methods.ts';
import {
  buildTemplateFamilyList,
  formatCompactDate,
  hasVersionDecisions,
  TemplatesError,
  versionDecisionRequired,
  versionLabel,
  versionUse,
} from './read-model.ts';
import { templateOperations } from './contract.ts';

function list(state, actorId, q = '', objectId = 'o1') {
  const view = templatesView(state);
  const person = view.people.find((item) => item.id === actorId) || null;
  return buildTemplateFamilyList(view, { person, objectId, q });
}

const rejects = (fn, code, reason) =>
  assert.throws(
    fn,
    (error) => error instanceof TemplatesError && error.code === code && error.reason === reason,
  );

const versionsById = (dto) =>
  Object.fromEntries(dto.families.flatMap((family) => family.versions).map((v) => [v.id, v]));

test('инженер: семейства в порядке каталога, версии по убыванию, фактические назначения', () => {
  const dto = list(templatesState(), 'u-eng');
  assert.equal(dto.mode, 'manage');
  assert.equal(dto.subtitle, 'Объект 1 · Шаблонов: 6');
  assert.deepEqual(dto.capabilities, { create: true, import: true, export: true });
  assert.deepEqual(
    dto.families.map((family) => [
      family.familyId,
      family.versions.map((v) => [v.label, v.statusLabel, v.appliedCount, v.positionsCount]),
    ]),
    [
      [
        'fA',
        [
          ['v2', 'Опубликована', 8, 5],
          ['v1', 'Опубликована', 2, 5],
        ],
      ],
      ['fB', [['v1', 'Опубликована', 5, 3]]],
      ['fC', [['v1', 'Опубликована', 3, 19]]],
      ['fD', [['v1', 'Черновик', 0, 5]]],
      ['fE', [['v1', 'Опубликована', 2, 7]]],
      ['tX1', [['v1', 'Черновик', 0, 5]]],
    ],
  );
  const fA = dto.families[0];
  assert.equal(fA.attribution.label, 'Инженер Демо · 10.01.2026, 12:45 МСК');
  assert.equal(fA.attribution.person.email, 'engineer@demo.invalid');
  assert.equal(fA.versions[1].attribution.dateLabel, '10.01.2026, 09:45 МСК');
  assert.deepEqual(fA.duplicateSource, { templateId: 'tA2', version: 2, published: true });
  // Метаданные семейства без записи templateFamilies – по последней изменённой версии.
  assert.equal(dto.families[2].attribution.label, 'Инженер Демо · 12.01.2026, 09:45 МСК');
});

test('инженер: кнопки строк и блокировки как в templateTable 8.12', () => {
  const dto = list(templatesState(), 'u-eng');
  const byId = versionsById(dto);
  assert.deepEqual(byId.tA2.allowedActions, [
    'open',
    'report',
    'decisions',
    'delete',
    'export',
    'showApplied',
  ]);
  assert.deepEqual(byId.tA1.allowedActions, ['open', 'delete', 'export', 'showApplied']);
  for (const id of ['tA2', 'tA1', 'tB1', 'tC1', 'tE1']) {
    assert.equal(
      byId[id].blockers.delete.message,
      'Версия используется квартирой или незавершённой работой',
    );
  }
  for (const id of ['tD1', 'tX1']) assert.deepEqual(byId[id].blockers, {});
  const families = Object.fromEntries(dto.families.map((family) => [family.familyId, family]));
  assert.deepEqual(families.fA.allowedActions, [
    'newVersion',
    'duplicate',
    'rename',
    'delete',
    'archive',
  ]);
  assert.equal(families.fA.blockers.delete.message, 'Шаблон используется – доступен только архив');
  assert.equal(families.fD.blockers.newVersion.reason, 'NO_PUBLISHED_VERSION');
  assert.equal(families.fD.blockers.delete, undefined);
  assert.equal(families.fD.duplicateSource.published, false);
  assert.equal(families.tX1.blockers.newVersion.reason, 'NO_PUBLISHED_VERSION');
  assert.equal(families.fB.blockers.newVersion, undefined);
});

test('admin и rp: доступны просмотр версии и её квартир, но не права инженера', () => {
  for (const actor of ['u-adm', 'u-rp', 'u-rptech']) {
    const dto = list(templatesState(), actor);
    assert.equal(dto.mode, 'view');
    assert.equal(dto.subtitle, 'Объект 1 · Шаблонов: 6');
    assert.deepEqual(dto.capabilities, { create: false, import: false, export: false });
    for (const family of dto.families) {
      assert.deepEqual(family.allowedActions, []);
      assert.deepEqual(family.blockers, {});
      assert.equal(family.duplicateSource, null);
      for (const version of family.versions) {
        assert.deepEqual(version.allowedActions, ['open', 'showApplied']);
        assert.deepEqual(version.blockers, {});
      }
    }
  }
});

test('доступ: tech/dev/manager – FORBIDDEN, чужой объект – NOT_FOUND, отель – без шаблонов', () => {
  const state = templatesState();
  for (const actor of ['u-tech', 'u-dev', 'u-man']) {
    rejects(() => list(state, actor), 'FORBIDDEN', 'TEMPLATES_READ_DENIED');
  }
  rejects(() => list(state, 'u-eng', '', 'o3'), 'NOT_FOUND', 'OBJECT_NOT_FOUND');
  rejects(() => list(state, 'u-adm', '', 'o3'), 'NOT_FOUND', 'TEMPLATES_NOT_SUPPORTED');
  rejects(() => list(state, 'u-eng', '', 'nope'), 'NOT_FOUND', 'OBJECT_NOT_FOUND');
  rejects(() => list(state, 'ghost'), 'UNAUTHENTICATED', 'UNKNOWN_ACTOR');
  state.people.find((item) => item.id === 'u-eng').active = false;
  rejects(() => list(state, 'u-eng'), 'FORBIDDEN', 'ACCOUNT_INACTIVE');
});

test('o2: только шаблоны своего объекта', () => {
  const dto = list(templatesState(), 'u-eng', '', 'o2');
  assert.equal(dto.subtitle, 'Объект 2 · Шаблонов: 1');
  assert.deepEqual(
    dto.families.map((family) => family.versions.map((v) => v.id)),
    [['tY1']],
  );
});

test('поиск «Название или версия»: подстрока «<имя> v<N>» без учёта регистра', () => {
  const state = templatesState();
  const ids = (q) =>
    list(state, 'u-eng', q).families.map((f) => [f.familyId, f.versions.map((v) => v.id)]);
  assert.deepEqual(ids('v2'), [['fA', ['tA2']]]);
  assert.deepEqual(ids('ШАБЛОН A V1'), [['fA', ['tA1']]]);
  assert.deepEqual(ids('черновик'), [['fD', ['tD1']]]);
  assert.deepEqual(ids('нет такого'), []);
  // Блокировка удаления семейства смотрит на все версии, даже не попавшие в фильтр.
  assert.equal(list(state, 'u-eng', 'v2').families[0].blockers.delete.reason, 'TEMPLATE_IN_USE');
  rejects(() => list(state, 'u-eng', 'x'.repeat(201)), 'VALIDATION', 'QUERY_INVALID');
});

test('решения по квартирам: keep по v2 не требует решения, начатая на v1 – требует', () => {
  const state = templatesState();
  const view = templatesView(state);
  const tA2 = view.templates.find((item) => item.id === 'tA2');
  const apartment = (id) => view.apartments.find((item) => item.id === id);
  assert.equal(versionDecisionRequired(view, apartment('a06'), tA2), false);
  assert.equal(versionDecisionRequired(view, apartment('a09'), tA2), true);
  // К5 в решениях не участвует (Р-31); возвращённый в работу – как любая начатая сборка (Р-123).
  const packed = { ...apartment('a09'), sealed: true };
  assert.equal(versionDecisionRequired(view, packed, tA2), false);
  const returned = { ...packed, sealed: false, started: true, phase: 'packing' };
  assert.equal(versionDecisionRequired(view, returned, tA2), true);
  const shipped = { ...apartment('a09'), sealed: true, shipped: true };
  assert.equal(versionDecisionRequired(view, shipped, tA2), false);
  shipped.workCase = { kind: 'service', status: 'Завершена' };
  assert.equal(versionDecisionRequired(view, shipped, tA2), false);
  shipped.workCase.status = 'В работе';
  assert.equal(versionDecisionRequired(view, shipped, tA2), true);
  assert.equal(
    hasVersionDecisions(
      view,
      view.templates.find((item) => item.id === 'tA1'),
    ),
    false,
  );
  apartment('a09').versionDecisions = [{ target: 'tA2', decision: 'Применить' }];
  assert.equal(hasVersionDecisions(view, tA2), false);
  assert.ok(!versionsById(list(state, 'u-eng')).tA2.allowedActions.includes('decisions'));
  apartment('a09').versionDecisions[0].canceled = true;
  assert.ok(versionsById(list(state, 'u-eng')).tA2.allowedActions.includes('decisions'));
  // Неначатая квартира и квартира у жителя решений не требуют.
  apartment('a09').changeWork = null;
  apartment('a09').started = false;
  assert.equal(versionDecisionRequired(view, apartment('a09'), tA2), false);
  apartment('a09').started = true;
  apartment('a09').resident = true;
  assert.equal(versionDecisionRequired(view, apartment('a09'), tA2), false);
});

test('versionUse: назначение, снимок и незавершённая работа держат версию, завершённая – нет', () => {
  const view = templatesView(templatesState());
  view.apartments.splice(0, view.apartments.length);
  assert.equal(versionUse(view, 'tC1'), false);
  view.apartments.push({
    id: 'x',
    obj: 'o1',
    changeWork: { status: 'Работы начаты', target: { id: 'tC1' } },
  });
  assert.equal(versionUse(view, 'tC1'), true);
  view.apartments[0].changeWork.status = 'Завершена';
  assert.equal(versionUse(view, 'tC1'), false);
  view.apartments.push({ id: 'y', obj: 'o1', snapshot: { id: 'tC1' } });
  assert.equal(versionUse(view, 'tC1'), true);
});

test('форматирование: vlab и дата МСК', () => {
  assert.equal(versionLabel({ version: 3 }), 'v3');
  assert.equal(versionLabel({ version: 3, rev: 1 }), 'v3.1');
  assert.equal(formatCompactDate('2026-01-10T09:45:00.000Z'), '10.01.2026, 12:45 МСК');
  assert.equal(formatCompactDate(null), 'Не зафиксировано');
  assert.equal(formatCompactDate('мусор'), 'Не зафиксировано');
});

test('актор только из учётной записи: роль без людей не получает доступа', () => {
  const state = templatesState();
  const view = templatesView(state);
  assert.equal(templatesActor(view, { role: 'engineer', actorId: 'u-eng' }).id, 'u-eng');
  assert.equal(templatesActor(view, { role: 'admin', actorId: 'u-eng' }), null);
  assert.equal(templatesActor(view, { role: 'engineer' }), null);
  assert.equal(templatesActor(view, { role: 'engineer', actorId: 'nobody' }), null);
  assert.equal(templatesActor(view, { role: 'hacker', actorId: 'u-eng' }), null);
  delete state.people;
  const bare = templatesView(state);
  assert.equal(templatesActor(bare, { role: 'engineer', actorId: 'engineer' }), null);
});

test('resolveActor оболочки авторитетен, битая форма отклоняется', async () => {
  let state = templatesState();
  delete state.people;
  const ApiError = class extends Error {
    constructor(code, message) {
      super(message);
      this.code = code;
    }
  };
  const session = { id: 's1', name: 'Сессия', roles: ['engineer'], objects: ['o1'], active: true };
  let resolved = session;
  const api = createTemplateMethods({
    read: () => state,
    save: (next) => (state = next),
    ApiError,
    resolveActor: () => resolved,
  });
  assert.equal(
    (await api.listTemplateFamilies({ role: 'engineer', objectId: 'o1' })).mode,
    'manage',
  );
  await assert.rejects(
    () => api.listTemplateFamilies({ role: 'engineer', objectId: 'o2' }),
    (error) => error.code === 'NOT_FOUND',
  );
  resolved = { id: 's1', roles: 'engineer', objects: ['o1'], active: true };
  await assert.rejects(
    () => api.listTemplateFamilies({ role: 'engineer', objectId: 'o1' }),
    (error) => error.code === 'UNAUTHENTICATED',
  );
});

test('контракт: описана операция списка и роли', () => {
  const operation = templateOperations.find((item) => item.operationId === 'listTemplateFamilies');
  assert.deepEqual(operation.roles, ['admin', 'rp', 'engineer']);
});

test('Р-107: причина у неактивной «Удалить шаблон» – «доступен только архив», у архивного – без неё', () => {
  const state = templatesState();
  const family = (s) => list(s, 'u-eng', '').families.find((f) => f.familyId === 'fA');
  assert.equal(
    family(state).blockers.delete.message,
    'Шаблон используется – доступен только архив',
  );
  state.templateFamilies['o1:fA'] = { ...state.templateFamilies['o1:fA'], archived: true };
  const archived = family(state);
  assert.equal(archived.archived, true);
  assert.equal(archived.blockers.delete.message, 'Шаблон используется');
});
