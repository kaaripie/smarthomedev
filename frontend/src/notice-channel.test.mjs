import test from 'node:test';
import assert from 'node:assert/strict';
import { listenNotices, notifyFailure, publishNotice } from './notice-channel.mjs';

test('Ошибки до и после подключения SDDS идут в общий канал с отрицательным видом', () => {
  const seen = [];
  notifyFailure('Ошибка чтения');
  const stop = listenNotices((...args) => seen.push(args));
  try {
    notifyFailure('');
    notifyFailure('Ошибка команды');
    publishNotice('Сохранено', { view: 'positive' });
    assert.deepEqual(seen, [
      ['Ошибка чтения', { view: 'negative' }],
      ['Ошибка команды', { view: 'negative' }],
      ['Сохранено', { view: 'positive' }],
    ]);
  } finally {
    stop();
  }
});
