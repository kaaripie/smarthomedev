// Группа устройств как цель команды сценария (согласовано 11.12.2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { scenarioEditor as E, scenarioModel as M } from './v8_12.ts';
import { SCENARIO_ERRORS, LIST_TEXT } from './texts.ts';
import { scenarioBound } from './final.ts';
import { catalogV812 } from '../template_editor/catalog.ts';
import { normalizeDraft } from '../template_editor/draft-model.ts';
import { createGroup, dissolveGroup } from '../template_editor/groups.ts';
import { validateTemplate } from '../template_editor/validate.ts';
import { demoTemplateContent } from '../api/demo-templates.ts';

const cat = catalogV812();
const grouped = () => {
  const t = normalizeDraft(cat, { ...structuredClone(demoTemplateContent.t1), name: 'Квартира' });
  return createGroup(cat, t, { name: 'Весь свет', room: 'r2', members: ['S1~1', 'S2'] }, 'grp1')
    .draft;
};
const withScenario = (t, actions) => ({
  ...t,
  scenarios: [
    {
      id: 'sc9',
      name: 'Свет группой',
      conditions: [{ kind: 'phrase', text: 'весь свет' }],
      actions,
    },
  ],
});

test('добавление действия «Группа устройств»: первая группа, команда «Включить»', () => {
  const t = grouped();
  assert.equal(E.addMenuDisabled(t).actions.group, false);
  assert.equal(E.addMenuDisabled({ ...t, groups: [] }).actions.group, true);
  const opened = E.openBuffer(t);
  const r = E.addLine(opened.buffer, t, 'actions', 'group');
  assert.deepEqual(r.buffer.actions[0], { kind: 'group', group: 'grp1', command: 'on' });
  assert.deepEqual(E.groupTargetOptions(t), [{ value: 'grp1', name: 'Весь свет', room: 'Холл' }]);
});

test('сценарий с группой валиден; команды – только общие для типа (вкл./выкл.)', () => {
  const t = withScenario(grouped(), [{ kind: 'group', group: 'grp1', command: 'off' }]);
  const sc = t.scenarios[0];
  assert.deepEqual(M.scenarioErrors(sc, t), []);
  assert.deepEqual(validateTemplate(cat, t, { scenarioErrors: M.templateScenarioErrors }), []);
  const bad = { ...sc, actions: [{ kind: 'group', group: 'grp1', command: 'toggle' }] };
  assert.deepEqual(M.scenarioErrors(bad, t), [SCENARIO_ERRORS.groupCommand('Весь свет')]);
  const view = M.scenarioRecipeView(t, sc);
  assert.deepEqual(view.actions[0].target, { name: 'Весь свет', room: 'Холл' });
  assert.equal(view.actions[0].detail, 'Выключить');
  assert.deepEqual(M.scenarioReferences(sc, t), ['S1', 'S2']);
  assert.equal(scenarioBound(M, t, { S1: 'i1' }, sc), false, 'нужны все устройства группы');
  assert.equal(scenarioBound(M, t, { S1: 'i1', S2: 'i2' }, sc), true);
});

test('расформированная группа в сценарии – ошибка в предпросмотре публикации', () => {
  const t = withScenario(grouped(), [{ kind: 'group', group: 'grp1', command: 'on' }]);
  const gone = dissolveGroup(t, 'grp1').draft;
  assert.deepEqual(M.scenarioErrors(gone.scenarios[0], gone), [SCENARIO_ERRORS.groupMissing]);
  assert.ok(
    validateTemplate(cat, gone, { scenarioErrors: M.templateScenarioErrors }).includes(
      SCENARIO_ERRORS.groupMissing,
    ),
  );
  assert.equal(
    M.scenarioRecipeView(gone, gone.scenarios[0]).actions[0].target.name,
    LIST_TEXT.groupNotFound,
  );
  assert.equal(E.groupTargetOptions(gone, 'grp1')[0].name, LIST_TEXT.groupNotFound);
  // Удаление устройства группы сценарием не блокируется: группа уходит, сценарий – с ошибкой.
  assert.deepEqual(M.scenariosUsing(t, 'S2'), []);
});

test('локальный сценарий с группой: устройства группы учитываются в правиле одной головы', () => {
  const t = grouped();
  t.positions.find((p) => p.code === 'S2').parent = 'H9';
  const sc = withScenario(t, [{ kind: 'group', group: 'grp1', command: 'on' }]).scenarios[0];
  assert.ok(M.scenarioErrors(sc, { ...t, scenarios: [sc] }).includes(SCENARIO_ERRORS.oneHead));
});
