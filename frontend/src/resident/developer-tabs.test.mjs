import test from 'node:test';
import assert from 'node:assert/strict';
import { DEVELOPER_TABS, DEVELOPER_DEFAULT_TAB, developerTabMatches } from './developer-tabs.mjs';

test('вкладки застройщика — как apartmentTabs() прототипа для side developer', () => {
  assert.deepEqual(Object.entries(DEVELOPER_TABS), [
    ['work', 'В работе'],
    ['all', 'Все'],
    ['inviteNeeded', 'Выдать приглашение'],
    ['inviteWaiting', 'Ждём жителя'],
    ['blocked', 'Передача заблокирована'],
    ['service', 'Сервис'],
    ['archive', 'У жителя'],
  ]);
  assert.equal(DEVELOPER_DEFAULT_TAB, 'work');
});

test('apartmentTabMatches: all — всё, без отгрузки — никуда, work — не у жителя, остальное — handoff', () => {
  const shipped = { id: 'a', shipped: true };
  const resident = { id: 'r', shipped: true, resident: true };
  const unshipped = { id: 'u', shipped: false };
  for (const row of [shipped, resident, unshipped]) assert.ok(developerTabMatches(row, 'all'));
  for (const tab of Object.keys(DEVELOPER_TABS).filter((t) => t !== 'all'))
    assert.equal(developerTabMatches(unshipped, tab, { handoff: tab }), false);
  assert.ok(developerTabMatches(shipped, 'work'));
  assert.equal(developerTabMatches(resident, 'work'), false);
  assert.ok(developerTabMatches(resident, 'archive', { handoff: 'archive' }));
  assert.ok(developerTabMatches(resident, 'archive'));
  for (const tab of ['inviteNeeded', 'inviteWaiting', 'blocked', 'service']) {
    assert.ok(developerTabMatches(shipped, tab, { handoff: tab }));
    assert.equal(developerTabMatches(shipped, tab, { handoff: 'other' }), false);
    assert.equal(developerTabMatches(shipped, tab, undefined), false);
    assert.equal(developerTabMatches(resident, tab, { handoff: tab }), false);
  }
});
