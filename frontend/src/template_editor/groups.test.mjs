// Правила групп устройств (согласовано 11.12.2026): чистые функции groups.ts и их связка с
// черновиком (draft-model), проверкой публикации (validate) и формой сохранения (demo-handlers).
import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogV812 } from './catalog.ts';
import { endpoint, materializePosition, validateNewPosition } from './compatibility.ts';
import {
  GROUP_TEXT,
  createGroup,
  dissolveGroup,
  firstMemberCandidates,
  groupCandidates,
  groupDialogState,
  groupIssues,
  groupOfKey,
  groupRoomItems,
  pruneGroups,
  removeFromGroup,
  roomTree,
  updateGroup,
  groupDescriptor,
} from './groups.ts';
import {
  normalizeDraft,
  nextDraftId,
  planDeletePosition,
  removeRoom,
  updateLogical,
} from './draft-model.ts';
import { validateTemplate } from './validate.ts';
import { structureIssues } from './demo-handlers.ts';
import { demoTemplateContent } from '../api/demo-templates.ts';

const cat = catalogV812();
const base = () =>
  normalizeDraft(cat, { ...structuredClone(demoTemplateContent.t1), name: 'Квартира' });
const roomOf = (t, key) => endpoint(cat, t, key).room;
const made = (t = base(), input = {}) => {
  const r = createGroup(
    cat,
    t,
    { name: 'Весь свет', room: 'r2', members: ['S1~1', 'S2'], ...input },
    'grp1',
  );
  assert.equal(r.ok, true, r.message);
  return r;
};

test('кандидаты: только исполнительные каналы со всей квартиры, с комнатой в строке', () => {
  const t = base();
  const all = groupCandidates(cat, t);
  assert.deepEqual(
    all.map((c) => c.key),
    ['S1~1', 'S1~2', 'S2'],
  );
  assert.ok(all.every((c) => c.type === 'S'));
  assert.match(all[0].label, /Верхний свет · S1 · Гостиная/);
  assert.match(all[2].label, /Холл$/);
  // Головное устройство и датчики в список не попадают.
  assert.ok(!all.some((c) => ['H1', 'Ws1', 'Ms1'].includes(c.code)));
  assert.deepEqual(
    firstMemberCandidates(cat, t).map((c) => c.key),
    ['S1~1', 'S1~2', 'S2'],
  );
});

test('модалка: первое устройство задаёт тип, следующее поле – пока есть каналы этого типа', () => {
  const t = base();
  let s = groupDialogState(cat, t, { name: 'Свет', room: 'r2', members: [] });
  assert.equal(s.type, '');
  assert.equal(s.showNext, false);
  assert.equal(s.canSave, false);
  s = groupDialogState(cat, t, { name: 'Свет', room: 'r2', members: ['S2'] });
  assert.equal(s.type, 'S');
  assert.equal(s.typeName, 'Выключатель');
  assert.deepEqual(
    s.next.map((c) => c.key),
    ['S1~1', 'S1~2'],
  );
  assert.equal(s.canSave, false, 'одного устройства мало');
  s = groupDialogState(cat, t, { name: 'Свет', room: 'r2', members: ['S2', 'S1~1', 'S1~2'] });
  assert.equal(s.showNext, false, 'каналы типа закончились');
  assert.equal(s.canSave, true);
  assert.equal(
    groupDialogState(cat, t, { name: ' ', room: 'r2', members: ['S2', 'S1~1'] }).canSave,
    false,
  );
  assert.equal(
    groupDialogState(cat, t, { name: 'Свет', room: 'r0', members: ['S2', 'S1~1'] }).canSave,
    false,
  );
  assert.ok(!groupRoomItems(t).some((r) => r.value === 'r0'));
});

test('создание: каналы наследуют комнату группы, исходный черновик не меняется', () => {
  const t = base();
  const r = made(t);
  assert.equal(roomOf(t, 'S1~1'), 'r1');
  assert.equal(roomOf(r.draft, 'S1~1'), 'r2');
  assert.equal(roomOf(r.draft, 'S1~2'), 'r1', 'канал вне группы остаётся в своей комнате');
  assert.deepEqual(r.draft.groups, [
    { id: 'grp1', name: 'Весь свет', room: 'r2', type: 'S', members: ['S1~1', 'S2'] },
  ]);
  assert.equal(r.message, GROUP_TEXT.created('Весь свет'));
  assert.deepEqual(validateTemplate(cat, r.draft), []);
  assert.deepEqual(structureIssues(cat, r.draft), {});
  assert.equal(
    nextDraftId({ ...r.draft, groups: [{ ...r.draft.groups[0], id: 'grp9' }] }, 'grp'),
    'grp10',
    'id групп входят в общий счётчик',
  );
});

test('создание: запреты по имени, комнате, числу, типу и занятости канала', () => {
  const t = base();
  const no = (input, message) => {
    const r = createGroup(
      cat,
      t,
      { name: 'Свет', room: 'r2', members: ['S2', 'S1~1'], ...input },
      'g',
    );
    assert.equal(r.ok, false);
    assert.equal(r.message, message);
  };
  no({ name: '  ' }, GROUP_TEXT.nameRequired);
  no({ name: 'x'.repeat(81) }, GROUP_TEXT.nameTooLong);
  no({ room: 'r0' }, GROUP_TEXT.roomRequired);
  no({ room: 'r9' }, GROUP_TEXT.roomRequired);
  no({ members: ['S2'] }, GROUP_TEXT.membersMin);
  no({ members: ['S2', 'S2'] }, GROUP_TEXT.membersMin);
  no({ members: ['S2', 'Ws1'] }, GROUP_TEXT.memberNotExecutor('Ws1'));
  no({ members: ['S2', 'H1'] }, GROUP_TEXT.memberNotExecutor('H1'));
  no({ members: ['S2', 'S9'] }, GROUP_TEXT.memberUnknown('S9'));
  no({ members: ['S2', 'S1~7'] }, GROUP_TEXT.memberUnknown('S1~7'));
  const grouped = made(t).draft;
  const taken = createGroup(
    cat,
    grouped,
    { name: 'Другая', room: 'r1', members: ['S1~2', 'S2'] },
    'g2',
  );
  assert.equal(taken.message, GROUP_TEXT.memberTaken('S2'));
  const dup = createGroup(
    cat,
    grouped,
    { name: 'весь СВЕТ', room: 'r1', members: ['S1~2', 'S1~1'] },
    'g2',
  );
  assert.equal(dup.message, GROUP_TEXT.nameExists);
  // Канал одной группы не предлагается для другой.
  assert.deepEqual(
    groupCandidates(cat, grouped).map((c) => c.key),
    ['S1~2'],
  );
  assert.deepEqual(
    firstMemberCandidates(cat, grouped),
    [],
    'один свободный канал – группу не собрать',
  );
});

test('разные типы в одной группе запрещены', () => {
  const t = base();
  const done = materializePosition(
    cat,
    t,
    validateNewPosition(cat, t, {
      type: 'R',
      model: cat.models.find((m) => m.typeId === 'R').id,
      parent: 'H1',
      room: 'r1',
      name: 'Реле бойлера',
    }).draftPosition,
    'R1',
    'pos-R1',
  ).template;
  const r = createGroup(cat, done, { name: 'Смесь', room: 'r1', members: ['S2', 'R1'] }, 'g');
  assert.equal(r.ok, false);
  assert.equal(r.message, GROUP_TEXT.memberType('R1'));
  assert.equal(groupDialogState(cat, done, { members: ['R1'] }).next.length, 0);
});

test('комната: у канала группы заблокирована, меняется только у всей группы', () => {
  const t = made().draft;
  const same = updateLogical(cat, t, 'S2', { room: 'r3', name: 'Ночник' });
  assert.equal(roomOf(same, 'S2'), 'r2', 'комната канала из группы не меняется');
  assert.equal(endpoint(cat, same, 'S2').name, 'Ночник', 'имя меняется как обычно');
  const moved = updateGroup(cat, t, 'grp1', { room: 'r3' });
  assert.equal(moved.ok, true);
  assert.equal(roomOf(moved.draft, 'S1~1'), 'r3');
  assert.equal(roomOf(moved.draft, 'S2'), 'r3');
  assert.equal(moved.draft.groups[0].room, 'r3');
  assert.deepEqual(validateTemplate(cat, moved.draft), []);
  const renamed = updateGroup(cat, t, 'grp1', { name: '  Ночной свет ' });
  assert.equal(renamed.draft.groups[0].name, 'Ночной свет');
  assert.equal(updateGroup(cat, t, 'grp1', { name: '' }).message, GROUP_TEXT.nameRequired);
  assert.equal(updateGroup(cat, t, 'grp1', { room: 'r0' }).message, GROUP_TEXT.roomRequired);
  assert.equal(updateGroup(cat, t, 'grp1', { name: 'Весь свет' }).noop, true);
});

test('«Убрать из группы»: канал остаётся в комнате; одиночная группа удаляется', () => {
  const three = made(base(), { members: ['S1~1', 'S1~2', 'S2'] }).draft;
  const r1 = removeFromGroup(three, 'S1~2');
  assert.equal(r1.dissolved, false);
  assert.deepEqual(r1.draft.groups[0].members, ['S1~1', 'S2']);
  assert.equal(roomOf(r1.draft, 'S1~2'), 'r2');
  assert.equal(groupOfKey(r1.draft, 'S1~2'), undefined);
  const r2 = removeFromGroup(r1.draft, 'S2');
  assert.equal(r2.dissolved, true);
  assert.deepEqual(r2.draft.groups, []);
  assert.equal(r2.message, GROUP_TEXT.dissolvedLast('Весь свет'));
  assert.equal(removeFromGroup(r2.draft, 'S2').ok, false);
});

test('«Расформировать группу»: группа удаляется, каналы остаются в её комнате', () => {
  const t = made().draft;
  const r = dissolveGroup(t, 'grp1');
  assert.equal(r.ok, true);
  assert.deepEqual(r.draft.groups, []);
  assert.equal(roomOf(r.draft, 'S1~1'), 'r2');
  assert.equal(r.message, GROUP_TEXT.dissolved('Весь свет'));
  assert.equal(dissolveGroup(t, 'nope').ok, false);
});

test('удаление устройства: каналы уходят из группы, одиночная группа удаляется', () => {
  const three = made(base(), { members: ['S1~1', 'S1~2', 'S2'] }).draft;
  const kept = planDeletePosition(cat, three, 'S2').apply();
  assert.deepEqual(kept.draft.groups[0].members, ['S1~1', 'S1~2']);
  assert.deepEqual(kept.dissolved, []);
  const gone = planDeletePosition(cat, made().draft, 'S1').apply();
  assert.deepEqual(gone.draft.groups, []);
  assert.deepEqual(gone.dissolved, ['Весь свет']);
  const none = planDeletePosition(cat, base(), 'S2').apply();
  assert.equal('groups' in none.draft, false, 'шаблон без групп не получает поле groups');
});

test('удаление комнаты группы расформировывает группу', () => {
  const r = removeRoom(made().draft, 'r2');
  assert.deepEqual(r.draft.groups, []);
  assert.deepEqual(r.dissolved, ['Весь свет']);
  assert.equal(roomOf(r.draft, 'S2'), 'r0');
  assert.deepEqual(validateTemplate(cat, r.draft), []);
});

test('pruneGroups: без изменений возвращает тот же объект', () => {
  const t = made().draft;
  assert.equal(pruneGroups(cat, t).draft, t);
  const t0 = base();
  assert.equal(pruneGroups(cat, t0).draft, t0);
});

test('проверка публикации: нарушенные правила групп – ошибки validateTemplate', () => {
  const t = made().draft;
  const bad = (patch, re) => {
    const x = structuredClone(t);
    Object.assign(x.groups[0], patch);
    const issues = groupIssues(cat, x);
    assert.ok(
      issues.some((s) => re.test(s)),
      issues.join('; '),
    );
    assert.ok(validateTemplate(cat, x).some((s) => re.test(s)));
  };
  bad({ members: ['S2'] }, /меньше двух/);
  bad({ room: 'r1' }, /комната устройства S1~1 не совпадает/);
  bad({ room: 'r0' }, /Неизвестная комната группы/);
  bad({ type: 'Ws' }, /тип не является исполнительным/);
  bad({ members: ['S2', 'Ms1'] }, /недопустимое устройство Ms1/);
  bad({ name: '' }, /название группы/);
  const twice = structuredClone(t);
  twice.groups.push({ ...twice.groups[0], id: 'grp2', name: 'Ещё' });
  assert.ok(groupIssues(cat, twice).some((s) => /недопустимое устройство S1~1/.test(s)));
  assert.ok(
    groupIssues(cat, { ...t, groups: [...t.groups, { ...t.groups[0], name: 'X' }] }).includes(
      GROUP_TEXT.issueId,
    ),
  );
});

test('форма сохранения: некорректные группы – TEMPLATE_STRUCTURE', () => {
  const t = made().draft;
  assert.deepEqual(structureIssues(cat, { ...t, groups: 'x' }), {
    groups: 'Некорректный список групп',
  });
  assert.deepEqual(structureIssues(cat, { ...t, groups: [{ ...t.groups[0], room: 'r9' }] }), {
    'groups[0]': 'Некорректная группа устройств',
  });
});

test('дерево комнаты: группа с каналами и каналы вне групп', () => {
  const t = made().draft;
  const hall = roomTree(cat, t, 'r2');
  assert.equal(hall.count, 3);
  assert.deepEqual(
    hall.groups.map((g) => [g.group.name, g.items.map((ep) => ep.key)]),
    [['Весь свет', ['S1~1', 'S2']]],
  );
  assert.deepEqual(
    hall.loose.map((ep) => ep.key),
    ['Ms1'],
  );
  assert.deepEqual(
    roomTree(cat, t, 'r1').loose.map((ep) => ep.key),
    ['H1', 'S1~2'],
  );
  assert.equal(groupDescriptor(cat, t.groups[0]), 'Выключатель · 2 устройства');
});
