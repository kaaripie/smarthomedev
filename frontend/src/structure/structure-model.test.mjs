// Общая модель «Структуры квартиры»: редактор шаблона и карточка наладки строят одинаковые
// комнаты, строки и группы-папки; пустые комнаты видны только в редакторе.
import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogV812 } from '../template_editor/catalog.ts';
import { normalizeDraft } from '../template_editor/draft-model.ts';
import { createGroup, devicesCount } from '../template_editor/groups.ts';
import { demoTemplateContent } from '../api/demo-templates.ts';
import {
  editorCounters,
  entryStatusLabels,
  editorStructure,
  installerCounters,
  installerKey,
  installerStructure,
} from './structure-model.ts';

const cat = catalogV812();
const draft = () => {
  const t = normalizeDraft(cat, { ...structuredClone(demoTemplateContent.t1), name: 'Квартира' });
  const r = createGroup(cat, t, { name: 'Свет', room: 'r2', members: ['S1~1', 'S2'] }, 'grp1');
  assert.equal(r.ok, true, r.message);
  r.draft.rooms.push({ id: 'r9', name: 'Кладовая' });
  return r.draft;
};

test('редактор: видны все комнаты, включая пустые и «Без комнаты»', () => {
  const t = draft();
  const rooms = editorStructure(cat, t, null);
  assert.deepEqual(
    rooms.map((r) => r.roomId),
    t.rooms.map((r) => r.id),
  );
  const empty = rooms.filter((r) => r.count === 0).map((r) => r.name);
  assert.ok(empty.includes('Кладовая'));
  assert.ok(empty.includes('Без комнаты'));
  for (const r of rooms.filter((x) => x.count === 0)) {
    assert.deepEqual([r.items, r.groups], [[], []]);
  }
});

test('редактор: группа выбирается заголовком, выбранная строка отмечена', () => {
  const t = draft();
  const rooms = editorStructure(cat, t, 'S2');
  const hall = rooms.find((r) => r.roomId === 'r2');
  assert.equal(hall.groups.length, 1);
  const [group] = hall.groups;
  assert.equal(group.selectable, true);
  assert.equal(group.caption, 'Группа · Выключатель · 2 устройства');
  assert.deepEqual(
    group.items.map((e) => [e.key, e.selected]),
    [
      ['S1~1', false],
      ['S2', true],
    ],
  );
  assert.ok(!hall.items.some((e) => group.items.some((g) => g.key === e.key)));
  const head = rooms.flatMap((r) => r.items).find((e) => e.code === 'H1');
  assert.equal(head.head, true);
  const picked = editorStructure(cat, t, 'group:grp1').find((r) => r.roomId === 'r2');
  assert.equal(picked.groups[0].selected, true);
  assert.ok(picked.groups[0].items.every((e) => !e.selected));
  assert.deepEqual(editorCounters(cat, t), [
    'Физических приборов: ' + t.positions.length,
    'Логических устройств: 6',
  ]);
});

const node = (code, room, extra = {}) => ({
  code,
  channel: '',
  name: code + ' имя',
  room,
  label: '',
  type: 'Выключатель',
  bound: false,
  done: false,
  group: '',
  ...extra,
});

test('наладчик: пустые комнаты и пустая «Без комнаты» не показываются', () => {
  const rooms = new Map([
    ['', []],
    ['Гостиная', [node('H1', 'Гостиная')]],
    ['Кладовая', []],
  ]);
  const view = installerStructure(rooms, [{ code: 'H1', head: true }], {
    code: null,
    channel: null,
  });
  assert.deepEqual(
    view.map((r) => [r.name, r.count]),
    [['Гостиная', 1]],
  );
  // «Без комнаты» с устройствами остаётся.
  const loose = installerStructure(new Map([['', [node('S1', '')]]]), [], {
    code: null,
    channel: null,
  });
  assert.deepEqual(
    loose.map((r) => r.name),
    ['Без комнаты'],
  );
});

test('наладчик: группа – только папка, строки со статусом, выбор по прибору и каналу', () => {
  const nodes = [
    node('S1', 'Холл', { channel: '1', name: 'Верхний свет', group: 'Свет', bound: true }),
    node('S2', 'Холл', { group: 'Свет', done: true, bound: true }),
    node('Ms1', 'Холл', { type: 'Датчик движения' }),
  ];
  const [hall] = installerStructure(
    new Map([['Холл', nodes]]),
    [{ code: 'S1', sn: 'SN-1', parent: 'H1' }],
    { code: 'S1', channel: '1' },
  );
  assert.deepEqual(
    hall.items.map((e) => e.code),
    ['Ms1'],
  );
  const [group] = hall.groups;
  assert.equal(group.selectable, false);
  assert.equal(group.caption, 'Группа · ' + devicesCount(2));
  assert.equal(group.caption, 'Группа · 2 устройства');
  const [s1, s2] = group.items;
  assert.equal(s1.key, installerKey(nodes[0]));
  assert.equal(s1.selected, true);
  assert.equal(s2.selected, false);
  assert.deepEqual(s1.lines, ['Выключатель · H1', 'S/N: SN-1']);
  assert.equal(s1.ariaLabel, 'S1 · Верхний свет Выключатель S/N: SN-1 · Назначено');
  assert.deepEqual(
    [s1.status, s2.status, hall.items[0].status],
    ['assigned', 'checked', 'unassigned'],
  );
  assert.equal(hall.items[0].ariaLabel.endsWith(' · ' + entryStatusLabels.unassigned), true);
  assert.equal(s2.ariaLabel.endsWith(' · Проверено'), true);
  assert.equal(hall.items[0].lines[1], 'Экземпляр не назначен');
  assert.deepEqual(
    installerCounters({ physicalBound: 1, physicalTotal: 5, logicalDone: 0, logicalTotal: 6 }),
    ['Физических приборов: 1 из 5 назначено', 'Логических устройств: 0 из 6 проверено'],
  );
});

test('склонение счётчика устройств', () => {
  assert.deepEqual([1, 2, 5, 11, 21, 22, 112].map(devicesCount), [
    '1 устройство',
    '2 устройства',
    '5 устройств',
    '11 устройств',
    '21 устройство',
    '22 устройства',
    '112 устройств',
  ]);
});
