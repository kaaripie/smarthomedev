import test from 'node:test';
import assert from 'node:assert/strict';
import { SELECT_LIST_PROPS, selectedValue } from './select-list.ts';

const items = [
  { value: 'S', label: 'Выключатель' },
  { value: 'R', label: 'Реле' },
  { value: '__group:Датчики', label: 'Датчики', disabled: true },
];

test('selectedValue: пункт списка проходит, снятие выбора и чужие значения – нет', () => {
  assert.equal(selectedValue(['S', { value: 'S' }], items), 'S');
  assert.equal(selectedValue([{ value: 'R' }, 'R'], items), 'R');
  assert.equal(selectedValue(['', { value: 'S' }], items), undefined, 'повторный клик по пункту');
  assert.equal(selectedValue([undefined], items), undefined);
  assert.equal(selectedValue(['X'], items), undefined);
  assert.equal(selectedValue(['__group:Датчики'], items), undefined, 'заголовок группы');
});

test('SELECT_LIST_PROPS: radio, портал над модалкой, ограниченная высота списка', () => {
  assert.equal(SELECT_LIST_PROPS.mode, 'radio');
  assert.equal(typeof SELECT_LIST_PROPS.portal, 'string');
  assert.ok(Number(SELECT_LIST_PROPS.zIndex) > 9000, 'выше SDDS Popup (9000)');
  assert.ok(SELECT_LIST_PROPS.listMaxHeight);
  assert.ok(Object.isFrozen(SELECT_LIST_PROPS));
});
